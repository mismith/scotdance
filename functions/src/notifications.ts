import { createHash } from 'node:crypto';
import type { App } from 'firebase-admin/app';
import type { DataSnapshot, Reference } from 'firebase-admin/database';
import { getMessaging, type MulticastMessage } from 'firebase-admin/messaging';
import tzlookup from '@photostructure/tz-lookup';
import type { SendAlertEmail } from './alertEmails';
import { ensemble, entryName, isTeam, teamMembers } from './utility/entries';

// Push alerts for people's favourite dancers, and competitions they've
// turned alerts on for (ADR 0008).
//
// Data:
//   users:favorites/{uid}/dancers/{aggregateId}      favourite dancers (written by the app)
//   users:favorites/{uid}/competitions/{competitionId}
//                                                    a competition's alerts, on
//   users:alertsOff/{uid}/dancers/{aggregateId}      a favourite dancer with alerts turned
//                                                    off: they're skipped
//   dancers:followers/{aggregateId}/{uid}            reverse indexes, kept in step by the
//   competitions:followers/{competitionId}/{uid}     favourite triggers (backfillFollowers
//                                                    builds them once)
//   users/{uid}/alerts = { enabled, results, morning, published }
//                                                    the person's choices: enabled must be
//                                                    true, and each kind is on unless false
//   users:tokens/{uid}/{key} = { token, platform, updatedAt }
//                                                    device push tokens: FCM registration
//                                                    tokens on iOS and Android alike (the app
//                                                    gets them from @capacitor-firebase/messaging).
//                                                    Never store a raw APNs token here: FCM
//                                                    rejects it, and the dead-token cleanup
//                                                    below would delete it.
//   notifications:sent/{key} = signature             what was last sent, so edits and re-saves
//                                                    don't notify twice for the same thing
//
// Results wait for the organiser to pause: the database trigger only checks
// there's someone to tell, then queues a Cloud Task that runs a minute later
// (getOnResultsSettled) and sends what stands, unless it's changed again.
//
// "It's published" goes by email to people with that competition's own alerts
// on and no phone registered: on the website nothing else can reach them.
//
// In the emulator nothing is sent to FCM (or emailed): each would-be message is written to
// notifications:log instead (System admin shows it as an outbox).

type Db = Reference;
type Change = { before: DataSnapshot; after: DataSnapshot };
type Ctx = { params: Record<string, string> };

export type AlertKind = 'results' | 'morning' | 'published';

const REVERSE_PREFIX = 'reverse:';
const TIE_SUFFIX = ':tie';
const OVERALL_ID = 'overall';
const CALLBACKS_ID = 'callbacks';
const DAY_MS = 86_400_000;
/** The morning summary goes out in this hour, local to the competition. */
const MORNING_HOUR = 6;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function ordinal(n: number) {
  const s = n % 100;
  if (s >= 11 && s <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

/**
 * Entry id → place (1-based), read the way the app reads stored placings
 * (web/src/lib/admin/results.ts): ["reverse:N"?, "entryId", "entryId:tie", …].
 * ":tie" ties a dancer with the one before; "reverse:N" means places were
 * entered from Nth up to 1st.
 */
export function parsePlacings(raw: unknown): Map<string, number> {
  const out = new Map<string, number>();
  if (!Array.isArray(raw) || !raw.length) return out;
  let entries = raw as unknown[];
  let reverseFrom: number | null = null;
  if (typeof entries[0] === 'string' && entries[0].startsWith(REVERSE_PREFIX)) {
    const n = Number.parseInt(entries[0].slice(REVERSE_PREFIX.length), 10);
    reverseFrom = n > 0 ? n : null;
    entries = entries.slice(1);
  }
  const rows = entries
    .filter((e): e is string => typeof e === 'string' && e.length > 0 && !e.startsWith(REVERSE_PREFIX))
    .map((e) => ({
      id: e.endsWith(TIE_SUFFIX) ? e.slice(0, -TIE_SUFFIX.length) : e,
      tie: e.endsWith(TIE_SUFFIX),
    }));
  rows.forEach((row, i) => {
    let place: number;
    if (reverseFrom != null) {
      const rest = rows.slice(i + 1);
      const offset = rest.findIndex((r) => !r.tie);
      const end = offset < 0 ? rows.length - 1 : i + offset;
      place = reverseFrom - end;
    } else {
      place = 1;
      for (let j = 0; j <= i; j += 1) if (j === 0 || !rows[j].tie) place = j + 1;
    }
    if (place > 0) out.set(row.id, place);
  });
  return out;
}

/** A stored competition date as an instant: 'YYYY-MM-DD' (read as noon UTC), ms, or an ISO string. */
function dateValue(date: unknown): Date | null {
  if (date == null || date === '') return null;
  let d: Date;
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) d = new Date(`${date}T12:00:00Z`);
  else if (typeof date === 'string' && /^\d{10,}$/.test(date)) d = new Date(Number(date));
  else d = new Date(date as string | number);
  return Number.isNaN(d.getTime()) ? null : d;
}

function daysFromToday(date: unknown, now = Date.now()): number | null {
  const d = dateValue(date);
  return d ? Math.round((d.getTime() - now) / DAY_MS) : null;
}

/** The competition's IANA time zone, from its coordinates; null without usable ones. */
export function competitionZone(comp: { lat?: unknown; lng?: unknown } | null | undefined): string | null {
  const { lat, lng } = comp ?? {};
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  try {
    return tzlookup(lat, lng);
  } catch {
    return null;
  }
}

/** The calendar day ('YYYY-MM-DD') and hour (0–23) at `at` in `timeZone`. */
export function localDayHour(at: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return { day: `${part('year')}-${part('month')}-${part('day')}`, hour: Number(part('hour')) };
}

/** The competition's calendar day where it's held. */
export function competitionDay(date: unknown, timeZone: string): string | null {
  const d = dateValue(date);
  if (!d) return null;
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  return localDayHour(d.getTime(), timeZone).day;
}

/**
 * Is it 06:00–06:59 on competition day where the competition is held? The
 * morning job runs hourly, so this is true on exactly one of its runs.
 */
export function isMorningOf(
  comp: { date?: unknown; lat?: unknown; lng?: unknown } | null | undefined,
  now = Date.now(),
): boolean {
  const zone = competitionZone(comp);
  if (!zone) return false;
  const local = localDayHour(now, zone);
  return local.hour === MORNING_HOUR && local.day === competitionDay(comp?.date, zone);
}

export interface ResultContext {
  competitionName?: string | null;
  /** Category and age group, e.g. "Premier 12 & Under". */
  groupName?: string | null;
  danceName?: string | null;
  overall: boolean;
  /** A trophy event's name, e.g. "Premier Dancer of the Day": its placings span age groups. */
  trophyEventName?: string | null;
}

/** A dance's name as people say it, without "the": "Highland Fling". */
function danceTitle(name: unknown) {
  const n = typeof name === 'string' ? name.trim() : '';
  return n.replace(/^the\s+/i, '') || 'Dance';
}

/**
 * One dancer's result alert: placed (with `place`) or not. The news goes in
 * the title, short enough for a lock screen ("Isla placed 1st"); which dance
 * and where, under it.
 */
export function resultMessage(ctx: ResultContext, firstName: string | null | undefined, place?: number) {
  const first = firstName?.trim() || 'Your dancer';
  const where = [ctx.groupName, ctx.competitionName].filter(Boolean).join(' · ');
  if (ctx.trophyEventName !== undefined) {
    const name = ctx.trophyEventName?.trim() || 'Trophy event';
    return place
      ? { title: `${first} placed ${ordinal(place)}`, body: [name, ctx.competitionName].filter(Boolean).join(' · ') }
      : { title: `${name} results are in`, body: ctx.competitionName ?? '' };
  }
  if (ctx.overall) {
    return {
      title: place ? `${first} placed ${ordinal(place)} overall` : 'Overall results are in',
      body: where,
    };
  }
  if (place) return { title: `${first} placed ${ordinal(place)}`, body: [danceTitle(ctx.danceName), where].filter(Boolean).join(' · ') };
  return { title: `${danceTitle(ctx.danceName)} results are in`, body: where };
}

/** "Ailsa", "Ailsa and Mairi", "Ailsa, Mairi, and Iona". */
const listNames = (names: string[]) => (names.length > 2
  ? `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
  : names.join(' and '));

/** "Isla’s duet", "Isla and Mairi’s group". */
function teamWho(firstNames: string[], size: number) {
  const names = firstNames.map((n) => n.trim()).filter(Boolean);
  const noun = ensemble(size);
  return names.length ? `${listNames(names)}’s ${noun}` : `Your dancer’s ${noun}`;
}

/**
 * A team's result alert (ADR 0012), for someone following one or more of its
 * members: "Isla’s duet placed 1st", or "Isla and Mairi’s group…", with its
 * name under it. Not placed says whose too: a dancer in a solo, a duet and a
 * trio would otherwise get three alerts that read the same.
 */
export function teamResultMessage(
  ctx: ResultContext,
  teamName: string,
  firstNames: string[],
  place?: number,
  /** How many dance in it: a duet, a trio, or a group. */
  size = 0,
) {
  const who = teamWho(firstNames, size);
  const where = [ctx.groupName, ctx.competitionName].filter(Boolean).join(' · ');
  if (!place) {
    return ctx.overall
      ? { title: `Overall results are in for ${who}`, body: [teamName, where].filter(Boolean).join(' · ') }
      : { title: `Results are in for ${who}`, body: [teamName, danceTitle(ctx.danceName), where].filter(Boolean).join(' · ') };
  }
  if (ctx.overall) return { title: `${who} placed ${ordinal(place)} overall`, body: [teamName, where].filter(Boolean).join(' · ') };
  return {
    title: `${who} placed ${ordinal(place)}`,
    body: [teamName, danceTitle(ctx.danceName), where].filter(Boolean).join(' · '),
  };
}

/** Someone a person follows in a dance: who, their place (if placed), and their alert were they the only one. */
export interface Followed {
  id: string;
  who: string;
  place?: number;
  alone: { title: string; body: string };
}

/**
 * A person's one alert for a dance (or overall, or a trophy event), however
 * many they follow in it. Placed ones by place: "Mairi 1st, Ailsa 2nd".
 * "Results are in" only when none of theirs placed. Just one placed (or
 * followed) reads as that one's own alert.
 */
export function personResultMessage(ctx: ResultContext, followed: Followed[]) {
  const placed = followed.filter((f) => f.place).sort((a, b) => (a.place as number) - (b.place as number));
  if (placed.length === 1) return placed[0].alone;
  if (!placed.length) return followed.length === 1 ? followed[0].alone : resultMessage(ctx, null);
  const places = placed.map((f) => `${f.who} ${ordinal(f.place as number)}`).join(', ');
  const where = [ctx.groupName, ctx.competitionName].filter(Boolean).join(' · ');
  if (ctx.trophyEventName !== undefined) {
    return { title: places, body: [ctx.trophyEventName?.trim() || 'Trophy event', ctx.competitionName].filter(Boolean).join(' · ') };
  }
  if (ctx.overall) return { title: `Overall: ${places}`, body: where };
  return { title: places, body: [danceTitle(ctx.danceName), where].filter(Boolean).join(' · ') };
}

/** What a person's alert says, in short: who placed where, or that results are in. */
export const placedSignature = (followed: Followed[]) => followed
  .filter((f) => f.place)
  .map((f) => `${f.id}:${f.place}`)
  .sort()
  .join(',') || 'in';

/**
 * A competition alert: the morning of, or when it's published. `names` are
 * the first names of the dancers the person follows who are entered (none
 * when they follow only the competition).
 */
export function competitionMessage(
  kind: 'morning' | 'published',
  competitionName: string | null | undefined,
  names: string[],
) {
  const competition = competitionName?.trim() || 'The competition';
  const who = names.length ? listNames(names) : null;
  const verb = names.length > 1 ? 'are' : 'is';
  if (kind === 'morning') {
    return {
      title: `${competition} is today`,
      body: who ? `${who} ${verb} dancing. Tap for platforms and dancing order.` : 'Tap for platforms and dancing order.',
    };
  }
  return {
    title: `${competition} is live`,
    body: who
      ? `${who} ${verb} on the dancer list. See platforms and dancing order.`
      : 'The dancer list and schedule are up.',
  };
}

interface Message {
  uid: string;
  kind: AlertKind;
  competitionId: string;
  title: string;
  body: string;
  link: string;
  /** Under notifications:sent. */
  key: string;
  /** What this message says, in short: the same signature isn't sent twice. */
  signature: string;
  /** Interrupts less than its kind usually does: results in, but none of theirs placed. */
  quiet?: boolean;
  /** No sound, no banner: it updates an alert just had (a results summary). */
  silent?: boolean;
  /** What it replaces on the phone, when that's more than `key` (a results summary). */
  replaces?: string;
  /** Results: its line in a summary. */
  line?: SummaryLine;
  /** Emailed instead, when there's no phone to send it to. */
  byEmail?: boolean;
  /** Not to phones: they never turned notifications on. */
  notPush?: boolean;
}

/**
 * How each kind interrupts. iOS: a placing is Time Sensitive (it gets through
 * Focus and the scheduled summary), the morning of is a normal alert, and a
 * dancer list going up is passive (no sound; it waits in Notification
 * Centre). Android: the channel of the same name, made by the app, at the
 * matching importance; people can change each in the phone's settings.
 */
const DELIVERY: Record<AlertKind, { interruption: string; relevance: number }> = {
  results: { interruption: 'time-sensitive', relevance: 1 },
  morning: { interruption: 'active', relevance: 0.7 },
  published: { interruption: 'passive', relevance: 0.4 },
};

/** Android's channel for results summaries updating silently. */
export const QUIET_RESULTS_CHANNEL = 'results-quiet';

/** A short id for what a message is about: a newer one replaces it on the phone. */
export const collapseId = (key: string) => createHash('sha256').update(key).digest('base64url');

/** What FCM is sent for one message to a person's devices. */
export function fcmMessage(
  m: Pick<Message, 'title' | 'body' | 'link' | 'competitionId' | 'kind' | 'key' | 'quiet' | 'silent' | 'replaces'>,
  tokens: string[],
): MulticastMessage {
  // Results in with none of theirs placed: a normal alert, as the morning of is.
  // A summary updating one just had: as quiet as a dancer list going up.
  const { interruption } = m.silent ? DELIVERY.published : m.quiet ? DELIVERY.morning : DELIVERY[m.kind];
  const { relevance } = m.quiet ? DELIVERY.morning : DELIVERY[m.kind];
  // A correction (placed 4th, then 3rd) replaces the alert it corrects.
  const replaces = collapseId(m.replaces ?? m.key);
  return {
    tokens,
    notification: { title: m.title, body: m.body },
    data: { link: m.link },
    apns: {
      headers: { 'apns-collapse-id': replaces },
      // threadId is sent as aps "thread-id": iOS groups a competition's alerts.
      payload: {
        aps: {
          ...(interruption !== 'passive' && { sound: 'default' }),
          threadId: m.competitionId,
          'interruption-level': interruption,
          'relevance-score': relevance,
        },
      },
    },
    // The icon is in the app's Android resources.
    // A silent summary goes on the quiet results channel, made by the app
    // (useAlerts). An app from before it shows it on its default channel, with a sound.
    android: { notification: { channelId: m.silent ? QUIET_RESULTS_CHANNEL : m.kind, tag: replaces, icon: 'ic_stat_scott', color: '#0065bd' } },
    // Delivery numbers per kind, in the Firebase console's messaging reports.
    fcmOptions: { analyticsLabel: m.kind },
  };
}

/** FCM says this token will never work: unregistered, or not an FCM token at all. */
export function isDeadToken(error: { code?: string; message?: string } | undefined) {
  const code = error?.code ?? '';
  if (/registration-token-not-registered|invalid-registration-token/.test(code)) return true;
  // invalid-argument also covers a bad message, which mustn't cost anyone their tokens.
  return /invalid-argument/.test(code) && /registration token/i.test(error?.message ?? '');
}

async function tokensFor(db: Db, uid: string) {
  const snap = await db.child(`users:tokens/${uid}`).get();
  return Object.entries((snap.val() || {}) as Record<string, { token?: string }>)
    .map(([key, v]) => ({ key, token: v?.token }))
    .filter((t): t is { key: string; token: string } => typeof t.token === 'string' && !!t.token);
}

/**
 * Claims a signature in one step, so two runs for the same thing (events can
 * arrive twice) can't both send. Returns how to give it back, or null when
 * it was sent already.
 */
async function claim(db: Db, key: string, signature: string) {
  const ledger = db.child(`notifications:sent/${key}`);
  let before: unknown = null;
  const claimed = await ledger.transaction((sent) => {
    before = sent;
    return sent === signature ? undefined : signature;
  });
  return claimed.committed ? () => ledger.set(before ?? null) : null;
}

/** Sends a claimed message (or logs it, in the emulator). Throws if FCM can't be reached. */
async function send(db: Db, app: App, m: Omit<Message, 'signature'>, emulated: boolean, email?: SendAlertEmail) {
  const tokens = m.notPush ? [] : await tokensFor(db, m.uid);
  const byEmail = !!m.byEmail && !tokens.length;
  if (emulated) {
    await db.child('notifications:log').push().set({
      uid: m.uid,
      title: m.title,
      body: m.body,
      link: m.link,
      kind: m.kind,
      ...(m.quiet && { quiet: true }),
      ...(m.silent && { silent: true }),
      competitionId: m.competitionId,
      tokens: tokens.length,
      ...(byEmail && { email: true }),
      at: Date.now(),
    });
    return;
  }
  if (byEmail) await email?.(m);
  if (!tokens.length) return;
  const res = await getMessaging(app).sendEachForMulticast(fcmMessage(m, tokens.map((t) => t.token)));
  // Forget tokens FCM says are gone.
  const dead = res.responses
    .map((r, i) => (!r.success && isDeadToken(r.error) ? tokens[i].key : null))
    .filter((k): k is string => !!k);
  await Promise.all(dead.map((k) => db.child(`users:tokens/${m.uid}/${k}`).remove()));
}

/** `shape` turns a claimed message into what's sent (a results summary). */
async function deliverOne(db: Db, app: App, m: Message, emulated: boolean, shape?: (m: Message) => Promise<Message>, email?: SendAlertEmail) {
  const giveBack = await claim(db, m.key, m.signature);
  if (!giveBack) return;
  try {
    await send(db, app, shape ? await shape(m) : m, emulated, email);
  } catch (e) {
    // Not sent (FCM unreachable, say): give the claim back, so a retry (the
    // results task's) sends it rather than finding it already sent.
    await giveBack();
    throw e;
  }
}

function deliver(db: Db, app: App, messages: Message[], emulated: boolean, shape?: (m: Message) => Promise<Message>, email?: SendAlertEmail) {
  return Promise.all(messages.map((m) => deliverOne(db, app, m, emulated, shape, email)));
}

/**
 * Results coming in quickly (an organiser catching up after the dancing) come
 * as one alert per competition that updates: more within this long of the
 * last make no sound.
 */
const SUMMARY_WINDOW_MS = 5 * 60_000;
/** Lines a summary shows; the rest are "and N more". */
const SUMMARY_LINES = 6;

/** One dance in a results summary. */
export interface SummaryLine {
  /** The age group, said when a summary spans more than one. */
  group: string;
  /** "Sword Dance", "Overall", "Premier Dancer of the Day". */
  label: string;
  /** "Jessica 1st, Sophie 3rd", or none placed. */
  places: string;
  /** Who placed, for the title. */
  placed: string[];
  link: string;
  at: number;
}

/** A dance's line in a person's results summary. */
export function summaryLine(ctx: ResultContext, followed: Followed[], link: string, at: number): SummaryLine {
  const placed = followed.filter((f) => f.place).sort((a, b) => (a.place as number) - (b.place as number));
  let label = danceTitle(ctx.danceName);
  if (ctx.trophyEventName !== undefined) label = ctx.trophyEventName?.trim() || 'Trophy event';
  else if (ctx.overall) label = 'Overall';
  return {
    group: ctx.groupName ?? '',
    label,
    places: placed.map((f) => `${f.who} ${ordinal(f.place as number)}`).join(', '),
    placed: [...new Set(placed.map((f) => f.who))],
    link,
    at,
  };
}

/**
 * Several dances' results at once, newest first: "Jessica and Sophie placed",
 * a line for each ("Sword Dance: Jessica 1st, Sophie 3rd"), then where.
 */
export function summaryMessage(lines: SummaryLine[], competitionName: string | null | undefined) {
  const newest = [...lines].sort((a, b) => b.at - a.at);
  const groups = [...new Set(newest.map((l) => l.group).filter(Boolean))];
  // Names in the order they placed; a line read back from the database has no empty list.
  const placed = [...new Set([...newest].reverse().flatMap((l) => l.placed ?? []))];
  const shown = newest.slice(0, SUMMARY_LINES).map((l) => {
    const label = groups.length > 1 && l.group && l.label !== l.group ? `${l.label}, ${l.group}` : l.label;
    return `${label}: ${l.places || 'results are in'}`;
  });
  const more = newest.length - shown.length;
  if (more) shown.push(`and ${more} more`);
  return {
    title: placed.length ? `${listNames(placed)} placed` : 'Results are in',
    body: [...shown, [groups.length === 1 ? groups[0] : null, competitionName].filter(Boolean).join(' · ')].filter(Boolean).join('\n'),
  };
}

interface Summary {
  since: number;
  last: number;
  lines: Record<string, SummaryLine>;
  /** A placing has sounded in this run. */
  placingSounded?: boolean;
}

/**
 * Fits a claimed results alert into the person's run of them for the
 * competition (notifications:summary/{competitionId}/{uid}): the first in a
 * while goes as it is; more within the window replace it with a summary,
 * silently, except the run's first placing (after "results are in"), which
 * sounds. Runs of a minute apart are an organiser catching up; live, dances
 * are further apart than the window, and each alert sounds.
 */
function summarise(db: Db, competitionName: string | null | undefined, at: number) {
  return async (m: Message): Promise<Message> => {
    const line = m.line as SummaryLine;
    // A dance's alert: its age group and dance (or Overall, sharing it).
    const dance = m.key.split('/').slice(1, 3).join(':');
    const placing = !m.quiet;
    let run: Summary | null = null;
    let sounds = true;
    await db.child(`notifications:summary/${m.competitionId}/${m.uid}`).transaction((now: Summary | null) => {
      const going = now && typeof now.last === 'number' && at - now.last < SUMMARY_WINDOW_MS;
      sounds = !going || (placing && !now.placingSounded);
      run = going
        ? { since: now.since, last: at, lines: { ...now.lines, [dance]: line }, placingSounded: !!now.placingSounded || (placing && sounds) }
        : { since: at, last: at, lines: { [dance]: line }, placingSounded: placing };
      return run;
    });
    const { since, lines } = run as unknown as Summary;
    const replaces = `${m.competitionId}/results/${m.uid}/${since}`;
    const all = Object.values(lines);
    if (all.length === 1) return { ...m, replaces, ...(!sounds && { silent: true }) };
    const links = new Set(all.map((l) => l.link.split('#')[0]));
    return {
      ...m,
      ...summaryMessage(all, competitionName),
      link: links.size === 1 ? [...links][0] : `/competitions/${m.competitionId}/results`,
      replaces,
      ...(!sounds && { silent: true }),
    };
  };
}

/** uid → whether they want this kind of alert (read once per uid). */
function wanted(db: Db, kind: AlertKind) {
  const seen = new Map<string, Promise<boolean>>();
  return (uid: string) => {
    if (!seen.has(uid)) {
      seen.set(uid, db.child(`users/${uid}/alerts`).get().then((snap) => {
        const a = snap.val() || {};
        return a.enabled === true && a[kind] !== false;
      }));
    }
    return seen.get(uid) as Promise<boolean>;
  };
}

/**
 * How a published alert may reach each person: a notification, if they've
 * turned those on, and an email if they've this competition's own alerts on
 * (its bell). Null when neither, or they've turned this kind off.
 */
function publishedRoutes(db: Db) {
  const wants = wanted(db, 'published');
  return async (uid: string, ownAlerts: boolean): Promise<Pick<Message, 'byEmail' | 'notPush'> | null> => {
    if (await wants(uid)) return { byEmail: ownAlerts };
    // (`enabled` is only ever a phone's: on the website the bell is all there is.)
    if (!ownAlerts || (await db.child(`users/${uid}/alerts/published`).get()).val() === false) return null;
    return { byEmail: true, notPush: true };
  };
}
const ownFollowers = async (db: Db, competitionId: string) => new Set(Object.keys((await db.child(`competitions:followers/${competitionId}`).get()).val() || {}));

/** One dance's results, as saved: sent once they've stood for a minute. */
export interface SettleTask {
  competitionId: string;
  groupId: string;
  danceId: string;
  results: unknown[];
}

type Entry = { firstName?: string; dancerId?: string; team?: boolean; title?: string };

/**
 * Who gets a dancer's alerts: everyone with them as a favourite, except anyone
 * who's turned their alerts off (users:alertsOff, ADR 0008).
 */
async function alertFollowers(db: Db, personId: string) {
  const uids = Object.keys((await db.child(`dancers:followers/${personId}`).get()).val() || {});
  const off = await Promise.all(uids.map(async (uid) => (await db.child(`users:alertsOff/${uid}/dancers/${personId}`).get()).val() === true));
  return uids.filter((_, i) => !off[i]);
}

/** The people in an entry, by profile: a dancer's entry is them; a team's, its members. */
export function peopleIn(entry: unknown): Array<{ dancerId: string; firstName: string }> {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  if (isTeam(entry)) {
    return teamMembers(entry as Parameters<typeof teamMembers>[0])
      .filter(([, m]) => typeof m.dancerId === 'string' && m.dancerId)
      .map(([, m]) => ({ dancerId: m.dancerId as string, firstName: text(m.firstName) }));
  }
  const e = entry as Entry | null;
  return e?.dancerId ? [{ dancerId: e.dancerId, firstName: text(e.firstName) }] : [];
}

/**
 * Everyone entered in an age group, with who gets their alerts: for
 * each one, the first names of the people they follow in the entry (a team
 * can have several).
 */
async function entriesWithFollowers(db: Db, competitionId: string, groupId: string) {
  const snap = await db.child(`competitions:data/${competitionId}/dancers`).orderByChild('groupId').equalTo(groupId).get();
  return Promise.all(
    Object.entries((snap.val() || {}) as Record<string, Entry>)
      .filter(([, entry]) => peopleIn(entry).length)
      .map(async ([entryId, entry]) => {
        const people = peopleIn(entry);
        const lists = await Promise.all(people.map((p) => alertFollowers(db, p.dancerId)));
        const names = new Map<string, string[]>();
        lists.forEach((uids, i) => uids.forEach((uid) => names.set(uid, [...(names.get(uid) ?? []), people[i].firstName])));
        return { entryId, entry, followers: [...names.keys()], names };
      }),
  );
}

/**
 * Who a results key is about: a trophy event's name and everyone dancing it
 * (entered in any of its age groups and, when it's danced and has callbacks,
 * called back), or (when the key is an age group) that group's entries.
 * Trophy event ids are push keys, never an age group's.
 */
async function entriesFor(db: Db, competitionId: string, groupId: string) {
  const trophyEvent = (await db.child(`competitions:data/${competitionId}/trophyEvents/${groupId}`).get()).val();
  if (!trophyEvent || typeof trophyEvent !== 'object') {
    return { trophyEvent: null, entries: await entriesWithFollowers(db, competitionId, groupId) };
  }
  const te = trophyEvent as { name?: string; danceId?: string; groupIds?: Record<string, unknown> };
  const [lists, callbacks] = await Promise.all([
    Promise.all(Object.keys(te.groupIds || {}).map((id) => entriesWithFollowers(db, competitionId, id))),
    te.danceId ? db.child(`competitions:data/${competitionId}/results/${groupId}/${CALLBACKS_ID}`).get().then((s) => s.val()) : null,
  ]);
  const calledBack = Array.isArray(callbacks) ? parsePlacings(callbacks) : null;
  const byEntry = new Map(lists.flat().filter((e) => !calledBack?.size || calledBack.has(e.entryId)).map((e) => [e.entryId, e]));
  return { trophyEvent: te, entries: [...byEntry.values()] };
}

/**
 * A trophy event's dancers, once per person (one entered in two age groups
 * has two entries), at their best place, if any.
 */
function byPerson(entries: Awaited<ReturnType<typeof entriesWithFollowers>>, placings: Map<string, number>) {
  const best = new Map<string, { entry: Entry; dancerId: string; place?: number; followers: string[] }>();
  entries.forEach(({ entryId, entry, followers }) => {
    if (!followers.length) return;
    const place = placings.get(entryId);
    const dancerId = entry.dancerId as string;
    const seen = best.get(dancerId);
    if (!seen || (place && (!seen.place || place < seen.place))) best.set(dancerId, { entry, dancerId, place, followers });
  });
  return [...best.values()];
}

/** Published, and (outside the emulator, whose data is years old) around competition day. */
async function liveCompetition(db: Db, competitionId: string, emulated: boolean) {
  const comp = (await db.child(`competitions/${competitionId}`).get()).val() || {};
  if (comp.published !== true) return null;
  // Backfilling old results must not notify.
  const days = daysFromToday(comp.date);
  if (!emulated && (days == null || days < -1 || days > 1)) return null;
  return comp as { name?: string };
}

/**
 * Results for one dance (or overall) were saved. Manage saves each placing as
 * it's tapped, so nothing is sent yet: if anyone follows a dancer in the age
 * group, `schedule` queues the dance for getOnResultsSettled, a minute on.
 */
export function getOnResultsWritten(db: Db, emulated: boolean, schedule: (task: SettleTask) => Promise<unknown>) {
  return async (change: Change, ctx: Ctx) => {
    const { competitionId, groupId, danceId } = ctx.params;
    if (danceId === CALLBACKS_ID) return;
    const after = change.after.val();
    if (!Array.isArray(after) || !after.length) return;
    if (same(change.before.val(), after)) return;
    // Championship mode switched on before anyone's placed: nothing to say yet.
    if (!parsePlacings(after).size) return;
    if (!(await liveCompetition(db, competitionId, emulated))) return;
    const { entries } = await entriesFor(db, competitionId, groupId);
    if (!entries.some((e) => e.followers.length)) return;
    await schedule({ competitionId, groupId, danceId, results: after });
  };
}

/**
 * A minute after a save: if the dance's results still stand as saved, its
 * followers hear, each person once: where theirs placed, or (none placed)
 * that results are in. Changed since, a later save's task has it.
 */
export function getOnResultsSettled(db: Db, app: App, emulated: boolean, now = () => Date.now()) {
  return async ({ competitionId, groupId, danceId, results }: SettleTask) => {
    const at = now();
    const dataRef = (path: string) => db.child(`competitions:data/${competitionId}/${path}`);
    if (!same((await dataRef(`results/${groupId}/${danceId}`).get()).val(), results)) return;
    const placings = parsePlacings(results);
    if (!placings.size) return;
    const comp = await liveCompetition(db, competitionId, emulated);
    if (!comp) return;

    const overall = danceId === OVERALL_ID;
    const { trophyEvent, entries } = await entriesFor(db, competitionId, groupId);
    let context: ResultContext;
    let link: string;
    if (trophyEvent) {
      context = { competitionName: comp.name, trophyEventName: trophyEvent.name ?? null, overall: false };
      link = `/competitions/${competitionId}/results/trophy-events/${groupId}`;
    } else {
      const [danceSnap, groupSnap] = await Promise.all([
        overall ? Promise.resolve(null) : dataRef(`dances/${danceId}/name`).get(),
        dataRef(`groups/${groupId}`).get(),
      ]);
      const group = groupSnap.val() || {};
      const category = group.categoryId
        ? (await dataRef(`categories/${group.categoryId}/name`).get()).val()
        : null;
      context = {
        competitionName: comp.name,
        groupName: [category, group.name].filter(Boolean).join(' '),
        danceName: danceSnap?.val(),
        overall,
      };
      link = `/competitions/${competitionId}/results/${groupId}#dance-${danceId}`;
    }

    // Each person's followed dancers (or teams) in it, by uid.
    const wants = wanted(db, 'results');
    const byUid = new Map<string, Followed[]>();
    const add = async (followers: string[], f: (uid: string) => Followed) => {
      const allowed = await Promise.all(followers.map(wants));
      followers.filter((_, i) => allowed[i]).forEach((uid) => byUid.set(uid, [...(byUid.get(uid) ?? []), f(uid)]));
    };
    if (trophyEvent) {
      // By person: one entered in two age groups counts once, at their best place.
      await Promise.all(byPerson(entries, placings).map(({ entry, dancerId, place, followers }) => add(followers, () => ({
        id: dancerId,
        who: entry.firstName?.trim() || 'Your dancer',
        place,
        alone: resultMessage(context, entry.firstName, place),
      }))));
    } else {
      await Promise.all(entries.map(({
        entryId, entry, followers, names,
      }) => {
        const place = placings.get(entryId);
        const size = teamMembers(entry).length;
        return add(followers, (uid) => (isTeam(entry)
          ? {
            id: entryId,
            who: teamWho(names.get(uid) ?? [], size),
            place,
            alone: teamResultMessage(context, entryName(entry), names.get(uid) ?? [], place, size),
          }
          : {
            id: entryId,
            who: entry.firstName?.trim() || 'Your dancer',
            place,
            alone: resultMessage(context, entry.firstName, place),
          }));
      }));
    }

    // An age group with one dance: its Overall says the same, so it shares the
    // dance's alert (sent once when they match, replacing it when they don't).
    const about = overall && !trophyEvent ? (await onlyDance(dataRef, groupId)) ?? danceId : danceId;
    const messages = [...byUid].map<Message>(([uid, followed]) => ({
      uid,
      kind: 'results',
      competitionId,
      ...personResultMessage(context, followed),
      link,
      // One per person: a newer one (another of theirs placed, a correction) replaces it.
      key: `${competitionId}/${groupId}/${about}/${uid}`,
      signature: placedSignature(followed),
      ...(!followed.some((f) => f.place) && { quiet: true }),
      line: summaryLine(context, followed, link, at),
    }));
    await deliver(db, app, messages, emulated, summarise(db, comp.name, at));
  };
}

/** An age group's dance, when it has just one. */
async function onlyDance(dataRef: (path: string) => Reference, groupId: string) {
  const dances = Object.entries(((await dataRef('dances').get()).val() || {}) as Record<string, { groupIds?: Record<string, unknown> }>)
    .filter(([, d]) => d?.groupIds?.[groupId]);
  return dances.length === 1 ? dances[0][0] : null;
}

/**
 * A dancer favourite is a follow of a person when it holds their name (v4
 * always stores one) and isn't one of the old app's per-competition keys
 * already copied to the person (oldDancers), as the app reads them
 * (web/src/stores/favorites.ts). The old app's `true` keys never are.
 */
const isPersonFollow = (value: unknown, key: string, oldDancers: Record<string, unknown> | null | undefined) =>
  typeof value === 'string' && !oldDancers?.[key];

/** Keeps dancers:followers in step with users:favorites/{uid}/dancers. */
export function getOnFavoriteWritten(db: Db) {
  return async (change: Change, ctx: Ctx) => {
    const { uid, aggregateId } = ctx.params;
    const ref = db.child(`dancers:followers/${aggregateId}/${uid}`);
    const value = change.after.val();
    const old = typeof value === 'string'
      ? (await db.child(`users:favorites/${uid}/oldDancers/${aggregateId}`).get()).val()
      : null;
    if (isPersonFollow(value, aggregateId, old ? { [aggregateId]: old } : null)) await ref.set(true);
    else await ref.remove();
  };
}

/** Keeps competitions:followers in step with users:favorites/{uid}/competitions. */
export function getOnCompetitionFavoriteWritten(db: Db) {
  return async (change: Change, ctx: Ctx) => {
    const { uid, competitionId } = ctx.params;
    const ref = db.child(`competitions:followers/${competitionId}/${uid}`);
    if (change.after.exists()) await ref.set(true);
    else await ref.remove();
  };
}

/** One-off: build dancers:followers and competitions:followers from existing favourites. */
export function getOnBackfillFollowers(db: Db) {
  return async () => {
    const all = (await db.child('users:favorites').get()).val() || {};
    const updates: Record<string, true> = {};
    let dancerFollows = 0;
    let competitionFollows = 0;
    type Fav = { dancers?: Record<string, unknown>; competitions?: Record<string, unknown>; oldDancers?: Record<string, unknown> };
    Object.entries(all as Record<string, Fav>).forEach(([uid, fav]) => {
      Object.entries(fav?.dancers || {}).forEach(([aggregateId, value]) => {
        if (!isPersonFollow(value, aggregateId, fav?.oldDancers)) return;
        updates[`dancers:followers/${aggregateId}/${uid}`] = true;
        dancerFollows += 1;
      });
      Object.keys(fav?.competitions || {}).forEach((competitionId) => {
        updates[`competitions:followers/${competitionId}/${uid}`] = true;
        competitionFollows += 1;
      });
    });
    // In batches: the database refuses one write this big.
    const paths = Object.keys(updates);
    for (let i = 0; i < paths.length; i += 500) {
      await db.update(Object.fromEntries(paths.slice(i, i + 500).map((p) => [p, true])));
    }
    return { dancerFollows, competitionFollows };
  };
}

/**
 * uid → first names of their favourite dancers entered in a competition (with
 * alerts on). People with the competition's own alerts on are included with
 * no names.
 */
async function recipientsFor(db: Db, competitionId: string) {
  // Everyone dancing: dancers, and the members of teams.
  const people = Object.values(
    ((await db.child(`competitions:data/${competitionId}/dancers`).get()).val() || {}) as Record<string, unknown>,
  ).flatMap(peopleIn);
  const byUid = new Map<string, Set<string>>();
  const personIds = [...new Set(people.map((p) => p.dancerId))];
  const firstName = new Map<string, string>();
  for (const p of people) if (p.firstName || !firstName.has(p.dancerId)) firstName.set(p.dancerId, p.firstName);
  const followerLists = await Promise.all(personIds.map((id) => alertFollowers(db, id)));
  followerLists.forEach((uids, i) => uids.forEach((uid) => {
    const set = byUid.get(uid) ?? new Set<string>();
    const name = firstName.get(personIds[i]);
    if (name) set.add(name);
    byUid.set(uid, set);
  }));
  const competitionFollowers = Object.keys((await db.child(`competitions:followers/${competitionId}`).get()).val() || {});
  competitionFollowers.forEach((uid) => byUid.set(uid, byUid.get(uid) ?? new Set()));
  return byUid;
}

async function notifyCompetition(
  db: Db,
  app: App,
  emulated: boolean,
  competitionId: string,
  comp: { name?: string },
  kind: 'morning' | 'published',
  signature: string,
  email?: SendAlertEmail,
) {
  const recipients = await recipientsFor(db, competitionId);
  const uids = [...recipients.keys()];
  const wants = wanted(db, kind);
  const own = kind === 'published' ? await ownFollowers(db, competitionId) : null;
  const route = publishedRoutes(db);
  const routes = new Map(await Promise.all(uids.map(async (uid) => (
    [uid, own ? await route(uid, own.has(uid)) : (await wants(uid)) ? {} : null] as const
  ))));
  const messages = uids.filter((uid) => routes.get(uid)).map<Message>((uid) => ({
    ...routes.get(uid),
    uid,
    kind,
    competitionId,
    ...competitionMessage(kind, comp.name, [...(recipients.get(uid) ?? [])]),
    link: `/competitions/${competitionId}/info`,
    key: `${competitionId}/${kind}/${uid}`,
    signature,
  }));
  await deliver(db, app, messages, emulated, undefined, email);
  return messages.length;
}

/**
 * A competition was published (organisers usually do this when the dancer
 * list is ready). Run it after the publish sync: that links entries to the
 * dancers people follow.
 */
export function getOnCompetitionPublished(
  db: Db,
  app: App,
  emulated: boolean,
  schedule: (task: LinkPublishedTask) => Promise<unknown> = async () => {},
  email?: SendAlertEmail,
) {
  return async (change: Change, ctx: Ctx) => {
    if (change.before.val() === true || change.after.val() !== true) return;
    const { competitionId } = ctx.params;
    const comp = (await db.child(`competitions/${competitionId}`).get()).val() || {};
    if (comp.published !== true) return;
    // Publishing an old competition (adding past results) must not notify.
    if (!fresh(comp.date, emulated)) return;
    // Linked ones are usually published together (the primary's publish is
    // copied to the others): the set's task sends one alert for them all.
    const linkId = (await db.child(`competitionLinks:of/${competitionId}`).get()).val();
    if (typeof linkId === 'string') {
      await schedule({ linkId });
      return;
    }
    await notifyCompetition(db, app, emulated, competitionId, comp, 'published', 'published', email);
  };
}

/** Recent enough that its going live is news (always, in the emulator). */
function fresh(date: unknown, emulated: boolean) {
  const days = daysFromToday(date);
  return emulated || (days != null && days >= -1);
}

/** A linked set, some of it just published: alerted a minute on, together. */
export interface LinkPublishedTask {
  linkId: string;
}

/** "Jul 5–11", "Jun 30–Jul 2". */
export function dateSpan(dates: unknown[]): string {
  const days = dates.map(dateValue).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime());
  if (!days.length) return '';
  const month = (d: Date) => d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const first = days[0];
  const last = days[days.length - 1];
  if (first.toISOString().slice(0, 10) === last.toISOString().slice(0, 10)) return `${month(first)} ${first.getUTCDate()}`;
  return month(first) === month(last) && first.getUTCFullYear() === last.getUTCFullYear()
    ? `${month(first)} ${first.getUTCDate()}–${last.getUTCDate()}`
    : `${month(first)} ${first.getUTCDate()}–${month(last)} ${last.getUTCDate()}`;
}

/**
 * Several linked competitions live at once, for one person: "7 competitions
 * are live, Jul 5–11". `names` are their followed dancers entered in any of them.
 */
export function linkedPublishedMessage(competitions: Array<{ name?: string; date?: unknown }>, names: string[]) {
  const n = competitions.length;
  const first = competitions[0]?.name?.trim() || 'The first';
  const who = names.length ? listNames(names) : null;
  const span = dateSpan(competitions.map((c) => c.date));
  return {
    title: `${n} competitions are live${span ? `, ${span}` : ''}`,
    body: who
      ? `${who} ${names.length > 1 ? 'are' : 'is'} on the dancer lists. See platforms and dancing order.`
      : `${first} and ${n - 1} ${n - 1 > 1 ? 'others' : 'other'}: dancer lists and schedules are up.`,
  };
}

/** A person's set alert in progress holds off another task's for the same set, unless it's this stale. */
const SET_LOCK_MS = 2 * 60_000;
/** Ones in a set that went live longer ago than this were announced then. */
const LIVE_WINDOW_MS = 30 * 60_000;
/** A sync still not done after this failed (its trigger stops at 9 minutes): go without it. */
const SYNC_WAIT_MS = 10 * 60_000;

interface LiveMark {
  since: number
  ready?: boolean
}

/**
 * notifications:live/{competitionId}: when it went live, and `ready` once
 * its dancers are synced (so alerts can find who follows them).
 */
export function liveMark(db: Db, competitionId: string, now = () => Date.now()) {
  const ref = db.child(`notifications:live/${competitionId}`);
  return {
    start: () => ref.set({ since: now(), ready: false }),
    ready: () => ref.child('ready').set(true),
    clear: () => ref.remove(),
  };
}

/**
 * A linked set's published ones, a minute after one went live: each person
 * hears once, about all of them they follow or have a dancer in. Someone with
 * just one of them gets the usual alert for it. Each competition is claimed
 * as its own alert would be, so none is ever sent twice; one published later
 * gets its own alert from its own task. Tasks for the same set can run side
 * by side: while one is sending a person's alert, the other tries again later
 * (throwing, so Cloud Tasks retries it) rather than splitting it in two.
 */
export function getOnLinkPublishedSettled(db: Db, app: App, emulated: boolean, now = () => Date.now(), email?: SendAlertEmail) {
  return async ({ linkId }: LinkPublishedTask) => {
    const link = (await db.child(`competitionLinks/${linkId}`).get()).val();
    const ids = Object.keys(link?.competitions ?? {});
    const live = (await Promise.all(ids.map(async (id) => {
      const [comp, mark] = await Promise.all([db.child(`competitions/${id}`).get(), db.child(`notifications:live/${id}`).get()]);
      return { comp: { id, ...(comp.val() || {}) }, mark: mark.val() as LiveMark | null };
    })))
      // Just gone live: one live since earlier was announced then.
      .filter(({ comp, mark }) => comp.published === true && fresh(comp.date, emulated) && typeof mark?.since === 'number' && now() - mark.since < LIVE_WINDOW_MS);
    // One still syncing: wait for it (Cloud Tasks retries), so its dancers' families hear once.
    const syncing = live.filter(({ mark }) => mark!.ready !== true && now() - mark!.since < SYNC_WAIT_MS);
    if (syncing.length) throw new Error(`Waiting for ${syncing.length} of this set to finish going live: trying again`);
    const comps = live.filter(({ mark }) => mark!.ready === true).map(({ comp }) => comp)
      .sort((a, b) => (dateValue(a.date)?.getTime() ?? 0) - (dateValue(b.date)?.getTime() ?? 0) || String(a.name ?? '').localeCompare(String(b.name ?? '')));
    if (!comps.length) return 0;
    const recipients = await Promise.all(comps.map((c) => recipientsFor(db, c.id)));
    const byUid = new Map<string, Array<{ comp: (typeof comps)[number]; names: Set<string> }>>();
    comps.forEach((comp, i) => recipients[i].forEach((names, uid) => {
      byUid.set(uid, [...(byUid.get(uid) ?? []), { comp, names }]);
    }));
    const own = new Map(await Promise.all(comps.map(async (c) => [c.id, await ownFollowers(db, c.id)] as const)));
    const route = publishedRoutes(db);
    let sent = 0;
    let held = 0;
    await Promise.all([...byUid].map(async ([uid, theirs]) => {
      const how = await route(uid, theirs.some(({ comp }) => own.get(comp.id)?.has(uid)));
      if (!how) return;
      const lock = db.child(`notifications:sent/link:${linkId}/published/${uid}`);
      const locked = await lock.transaction((at) => (typeof at === 'number' && now() - at < SET_LOCK_MS ? undefined : now()));
      if (!locked.committed) {
        held += 1;
        return;
      }
      try {
        const claims = await Promise.all(theirs.map(({ comp }) => claim(db, `${comp.id}/published/${uid}`, 'published')));
        const unsent = theirs.filter((_, i) => claims[i]);
        if (!unsent.length) return;
        const names = [...new Set(unsent.flatMap((t) => [...t.names]))];
        const one = unsent.length === 1;
        const head = unsent[0].comp;
        try {
          await send(db, app, {
            ...how,
            uid,
            kind: 'published',
            competitionId: head.id,
            ...(one ? competitionMessage('published', head.name, names) : linkedPublishedMessage(unsent.map((t) => t.comp), names)),
            link: `/competitions/${head.id}/info`,
            key: one ? `${head.id}/published/${uid}` : `link:${linkId}/published/${uid}`,
          }, emulated, email);
          sent += 1;
        } catch (e) {
          await Promise.all(claims.filter(Boolean).map((giveBack) => giveBack!()));
          throw e;
        }
      } finally {
        await lock.set(null);
      }
    }));
    if (held) throw new Error(`Another task was sending ${held} of this set's alerts: trying again`);
    return sent;
  };
}

/**
 * Morning of competition day, 06:00 where it's held: a summary for everyone
 * following someone entered (or the competition). Runs hourly.
 */
export async function sendMorningSummaries(db: Db, app: App, emulated: boolean, now = Date.now()) {
  const utcDay = (offset: number) => new Date(now + offset * DAY_MS).toISOString().slice(0, 10);
  const byDate = db.child('competitions').orderByChild('date');
  // Today somewhere is yesterday, today or tomorrow in UTC. Dates are mostly
  // 'YYYY-MM-DD'; ISO strings sort just after their day, and some are ms.
  const [strings, numbers] = await Promise.all([
    byDate.startAt(utcDay(-1)).endAt(`${utcDay(1)}\uf8ff`).get(),
    byDate.startAt(Date.parse(`${utcDay(-1)}T00:00:00Z`)).endAt(Date.parse(`${utcDay(2)}T00:00:00Z`) - 1).get(),
  ]);
  type Comp = { name?: string; date?: unknown; lat?: unknown; lng?: unknown; published?: unknown };
  const candidates = Object.entries({ ...(strings.val() || {}), ...(numbers.val() || {}) } as Record<string, Comp>)
    .filter(([, c]) => c?.published === true);
  const unplaced = candidates.filter(([, c]) => !competitionZone(c)).length;
  if (unplaced) {
    console.warn(`morningSummaries: ${unplaced} published competition(s) around today have no coordinates, so no morning summary`);
  }
  const due = candidates.filter(([, c]) => isMorningOf(c, now));
  const counts = await Promise.all(due.map(([id, c]) => {
    const day = competitionDay(c.date, competitionZone(c) as string);
    // Per competition and day: a re-run in the same hour can't send twice.
    return notifyCompetition(db, app, emulated, id, c, 'morning', `morning:${day}`);
  }));
  return { competitions: due.length, messages: counts.reduce((a, b) => a + b, 0) };
}

/**
 * One competition's morning summary, now, whatever the time: for trying it
 * out (System admin › Tools offers it on a local emulator, where scheduled
 * jobs don't run). Sends to each person once a day, as the hourly job does.
 */
export async function sendMorningSummaryNow(db: Db, app: App, emulated: boolean, competitionId: string) {
  const comp = (await db.child(`competitions/${competitionId}`).get()).val();
  if (!comp?.published) return { messages: 0 };
  const day = competitionDay(comp.date, competitionZone(comp) ?? 'UTC');
  return { messages: await notifyCompetition(db, app, emulated, competitionId, comp, 'morning', `morning:${day}`) };
}
