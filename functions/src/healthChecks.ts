import type { Reference } from 'firebase-admin/database';
import {
  AFTER, BEFORE, SETTLING_DAYS, checkCompetition, daysBetween, daysInWords, lastDay, resultsToFinish, setupToFinish, type ResultToFinish,
} from '../../shared/healthChecks';
import type { RawData, RawScheduleDay } from '../../shared/plans/types';
import { compareKeys, pushIdTime } from '../../shared/util';
import { linkOf } from './links';
import { competitionDay, competitionZone, localDayHour } from './notifications';
import { getPostmark } from './utility/email';
import { V4_SITE, appModel, sendOptions, sentFrom, summary } from './utility/emailModel';
import { oneAddress } from './utility/recipients';

// Competition checks (ADR 0023): an email to a competition's admins two weeks
// before it, if it isn't listed or has no judges, and one two days after it,
// if there are results to finish. Only when there's something to do, and once
// each. Linked competitions share one email of each.
//
//   healthChecks:sent/{before|after}/{competitionId} = { done, to: { [uid]: at } }
//   healthChecks:running = at            while a run is going
//
// Only functions read or write these. `done` means it's been looked at, whether
// or not there was anything to say; `to` is who has been emailed, so a run
// that's retried or doubled can't email anyone twice.

type Kind = 'before' | 'after';

/** Emails go out in these hours, where it's held. The first run of the day usually does it; the rest catch up after a failure. */
const HOURS = { from: 9, until: 18 };
/** Most of them are here, for the few without coordinates. */
const FALLBACK_ZONE = 'America/Toronto';
const DAY_MS = 24 * 60 * 60 * 1000;
/** A run that crashed holds the lock no longer than this (they time out after 5 minutes). */
const LOCK_MS = 10 * 60 * 1000;
/** Longer lists end "And 4 more". */
const MOST_ITEMS = 8;

/** Database values: untyped JSON. */
type Json = any;

interface Config {
  db: Reference;
  name?: string;
  description?: string;
  email?: string;
}
interface Auth {
  getUser(uid: string): Promise<{ email?: string; disabled?: boolean }>;
}

interface Item {
  title: string;
  detail: string;
  link: string;
}
/** One competition's part of an email. */
interface Section {
  id: string;
  competition: Json;
  items: Item[];
  /** How many didn't fit. */
  more: number;
  /** After it, and nothing was entered at all: it may not have gone ahead. */
  empty: boolean;
  /** Only one result is left. */
  single: boolean;
}

/** The linked competitions one email covers, or just the one. */
interface Unit {
  primary: string | null;
  members: Array<{ id: string; competition: Json; day: string }>;
  zone: string;
}

const val = async (db: Reference, path: string): Promise<Json> => (await db.child(path).get()).val();

/** Competitions dated near enough to `now` for either check, by id. */
async function nearby(db: Reference, now: number): Promise<Record<string, Json>> {
  const utcDay = (offset: number) => new Date(now + offset * DAY_MS).toISOString().slice(0, 10);
  // (A schedule can run up to 14 days past the competition's own date.)
  const [from, to] = [utcDay(-AFTER.until - 15), utcDay(BEFORE.from + 1)];
  const byDate = db.child('competitions').orderByChild('date');
  // Dates are mostly 'YYYY-MM-DD'; ISO strings sort just after their day, and some are ms.
  const [strings, numbers] = await Promise.all([
    byDate.startAt(from).endAt(`${to}\uf8ff`).get(),
    byDate.startAt(Date.parse(`${from}T00:00:00Z`)).endAt(Date.parse(`${to}T00:00:00Z`) + DAY_MS - 1).get(),
  ]);
  return { ...(strings.val() || {}), ...(numbers.val() || {}) };
}

/** A competition with the ones it's linked to that are still there, in date order. */
async function unitOf(db: Reference, id: string, competition: Json): Promise<Unit> {
  const link = await linkOf(db, id);
  const ids = link?.members.includes(id) ? link.members : [id];
  const found = await Promise.all(ids.map(async (cid) => ({ id: cid, competition: cid === id ? competition : await val(db, `competitions/${cid}`) })));
  const zone = found.map((m) => competitionZone(m.competition)).find(Boolean) ?? FALLBACK_ZONE;
  const members = found
    .map((m) => ({ ...m, day: competitionDay(m.competition?.date, zone) }))
    .filter((m): m is Unit['members'][number] => !!m.day)
    .sort((a, b) => compareKeys(a.day, b.day) || compareKeys(a.id, b.id));
  return { primary: ids.length > 1 ? link?.primary ?? null : null, members, zone };
}

/** The last day of the last one. */
async function unitLastDay(db: Reference, unit: Unit): Promise<string> {
  const ends = await Promise.all(unit.members.map(async ({ id, day }) => {
    const days = Object.values((await val(db, `competitions:data/${id}/schedule/days`)) ?? {}) as RawScheduleDay[];
    return lastDay(day, days
      .sort((a, b) => (a?.order ?? Infinity) - (b?.order ?? Infinity) || 0)
      .map((d) => competitionDay(d?.date, unit.zone)));
  }));
  return ends.sort(compareKeys).at(-1)!;
}

/** Which check is due today, and how many days off it is. */
async function dueCheck(db: Reference, unit: Unit, today: string, now: number): Promise<{ kind: Kind; days: number } | null> {
  const ahead = daysBetween(today, unit.members[0].day);
  if (ahead > 0) {
    if (ahead > BEFORE.from || ahead < BEFORE.until) return null;
    // An id that isn't a push id is from long ago.
    const newest = Math.max(...unit.members.map((m) => pushIdTime(m.id) ?? 0));
    return now - newest >= SETTLING_DAYS * DAY_MS ? { kind: 'before', days: ahead } : null;
  }
  if (-daysBetween(today, unit.members.at(-1)!.day) < AFTER.from) return null;
  const since = daysBetween(await unitLastDay(db, unit), today);
  return since >= AFTER.from && since <= AFTER.until ? { kind: 'after', days: since } : null;
}

// --- What each says

async function beforeSection(db: Reference, unit: Unit, { id, competition }: Unit['members'][number], manage: string): Promise<Section> {
  // What it takes from the main one is only fixed there, so it's only said there.
  const shared = unit.primary && unit.primary !== id ? await val(db, `competitionLinks:sync/${id}`) : null;
  const todo = setupToFinish(checkCompetition(competition, { staff: await val(db, `competitions:data/${id}/staff`) }), {
    visibility: shared?.visibility === true,
    staff: shared?.staff === true,
  });
  const items: Item[] = [];
  if (todo.unlisted) items.push({ title: 'List it', detail: 'It’s hidden, so families can’t find it in the competitions list', link: `${manage}/details` });
  if (todo.judges) {
    items.push({
      title: todo.piper ? 'Add the judges and piper' : 'Add the judges',
      detail: 'None are on it yet. If they aren’t booked, add them when they are',
      link: `${manage}/staff`,
    });
  }
  return { id, competition, items, more: 0, empty: false, single: false };
}

const RESULT_DETAIL: Record<ResultToFinish['kind'], string> = {
  'stand-in': 'Has a “?” where a number was missed. Choose who it was',
  dance: 'No results yet. Add them, or switch on No results',
  group: 'No results yet for any of its dances',
  all: 'None are in yet. If they won’t be posted here, you can hide the Results tab',
};

async function afterSection(db: Reference, { id, competition }: Unit['members'][number], manage: string): Promise<Section> {
  const data = ((await val(db, `competitions:data/${id}`)) ?? {}) as RawData;
  const todo = resultsToFinish(checkCompetition(competition, data), data);
  const items = todo.map(({ kind, label, groupId, danceId }) => ({
    title: label || 'Add the results',
    detail: RESULT_DETAIL[kind],
    link: [`${manage}/results`, groupId, danceId].filter(Boolean).join('/'),
  }));
  return {
    id,
    competition,
    items: items.slice(0, MOST_ITEMS),
    more: Math.max(0, items.length - MOST_ITEMS),
    empty: todo[0]?.kind === 'all',
    single: todo.length === 1 && !!todo[0].danceId,
  };
}

const nameOf = (competition: Json) => String(competition?.name ?? '').trim() || 'Your competition';

function beforeWords(title: string, sections: Section[], days: number) {
  const count = sections.reduce((n, s) => n + s.items.length, 0);
  const things = count === 1 ? 'One thing' : count === 2 ? 'A couple of things' : 'A few things';
  const heading = `${title} ${sections.length > 1 ? 'are' : 'is'} ${daysInWords(days)} away`;
  return { heading, subject: heading, intro: `${things} to check before then:` };
}

function afterWords(title: string, sections: Section[]) {
  const several = sections.length > 1;
  const nearly = sections.every((s) => !s.empty);
  const left = !nearly ? 'results to finish' : !several && sections[0].single ? 'a result to finish' : 'a few results to finish';
  return {
    heading: left.charAt(0).toUpperCase() + left.slice(1),
    subject: `${title}: ${left}`,
    intro: nearly ? `${several ? 'They’re' : 'It’s'} nearly complete. Here’s what’s left:` : 'Here’s what’s left:',
  };
}

/** What the template is given: the parts of the email that are about this admin's competitions. */
function modelFor(config: Config, unit: Unit, sections: Section[], { kind, days }: { kind: Kind; days: number }) {
  const site = sentFrom(V4_SITE);
  const [first] = sections;
  const several = sections.length > 1;
  const name = nameOf(first.competition);
  const others = sections.length - 1;
  const title = several ? `${name} and ${others} linked ${others === 1 ? 'competition' : 'competitions'}` : name;
  const manage = (id: string) => `${site.url}/competitions/${id}/manage`;
  const { heading, subject, intro } = kind === 'before' ? beforeWords(title, sections, days) : afterWords(title, sections);
  // Before, any of them might be off. After, only one with nothing in it.
  const maybeOff = kind === 'before' ? sections : sections.filter((s) => s.empty);
  return {
    app: appModel(config, site),
    subject,
    heading,
    intro,
    competition: { name: title },
    sections: sections.map((s) => ({
      name: nameOf(s.competition),
      summary: summary({ ...s.competition, date: unit.members.find((m) => m.id === s.id)?.day }),
      items: s.items,
      more: s.more ? { count: s.more, link: `${manage(s.id)}/results` } : null,
    })),
    // Where Delete competition is; with several to choose from, the list of them.
    remove: maybeOff.length ? { link: maybeOff.length === 1 ? `${manage(maybeOff[0].id)}/details#delete` : `${site.url}/manage` } : null,
    button: several
      ? { label: 'Open Manage', link: `${site.url}/manage` }
      : { label: kind === 'before' ? 'Open Manage' : 'Open Results', link: kind === 'before' ? manage(first.id) : `${manage(first.id)}/results` },
    settings: { link: `${site.url}/settings?checks` },
  };
}

// --- Sending

/** Postmark won't deliver to this address (it bounced before, or isn't one): trying again won't help. */
const undeliverable = (err: Json) => err?.code === 406 || err?.code === 300;

/** Emails one admin, unless it has already. Returns false when it should be tried again. */
async function emailAdmin(config: Config, auth: Auth, emulated: boolean, unit: Unit, uid: string, sections: Section[], due: { kind: Kind; days: number }, now: number): Promise<boolean> {
  const { db } = config;
  if ((await val(db, `users/${uid}/emails/checks`)) === false) return true;
  let to: string | null;
  try {
    const user = await auth.getUser(uid);
    to = user.disabled ? null : oneAddress(user.email);
  } catch (err: Json) {
    // Deleted since; anything else may pass.
    return err?.code === 'auth/user-not-found';
  }
  if (!to) return true;

  // Claimed before it's sent: a run that dies in between sends none, never two.
  const claims: Array<{ section: Section; ledger: Reference }> = [];
  for (const section of sections) {
    const ledger = db.child(`healthChecks:sent/${due.kind}/${section.id}/to/${uid}`);
    const { committed } = await ledger.transaction((at) => (at ? undefined : now));
    if (committed) claims.push({ section, ledger });
  }
  if (!claims.length) return true;

  const alias = `competition-check-${due.kind}`;
  const TemplateModel = modelFor(config, unit, claims.map((c) => c.section), due);
  try {
    // Nothing leaves an emulator: it's written down instead.
    if (emulated) await db.child('healthChecks:log').push().set({ to, alias, model: TemplateModel, at: now });
    else await getPostmark().sendEmailWithTemplate({ From: config.email, To: to, ...sendOptions(alias), TemplateModel });
    return true;
  } catch (err) {
    console.error(`${alias} email failed`, err);
    if (undeliverable(err)) return true;
    await Promise.all(claims.map((c) => c.ledger.set(null)));
    return false;
  }
}

async function runUnit(config: Config, auth: Auth, emulated: boolean, unit: Unit, now: number) {
  const { db } = config;
  const { day: today, hour } = localDayHour(now, unit.zone);
  if (!unit.members.length || hour < HOURS.from || hour >= HOURS.until) return;
  const due = await dueCheck(db, unit, today, now);
  if (!due) return;

  const ledger = (id: string) => db.child(`healthChecks:sent/${due.kind}/${id}/done`);
  const done = await Promise.all(unit.members.map(async (m) => (await ledger(m.id).get()).exists()));
  const members = unit.members.filter((_, i) => !done[i]);
  if (!members.length) return;

  const manage = (id: string) => `${sentFrom(V4_SITE).url}/competitions/${id}/manage`;
  const sections = (await Promise.all(members.map((m) => (due.kind === 'before' ? beforeSection(db, unit, m, manage(m.id)) : afterSection(db, m, manage(m.id))))))
    .filter((s) => s.items.length);

  // Each admin hears only about the ones they run.
  const admins = new Map<string, Section[]>();
  for (const section of sections) {
    const users = (await val(db, `competitions:permissions/${section.id}/users`)) ?? {};
    for (const [uid, on] of Object.entries(users)) if (on === true) admins.set(uid, [...(admins.get(uid) ?? []), section]);
  }
  const sent: boolean[] = [];
  for (const [uid, theirs] of admins) sent.push(await emailAdmin(config, auth, emulated, unit, uid, theirs, due, now));
  // Left open when one failed: the next run picks up just those.
  if (sent.every(Boolean)) await Promise.all(members.map((m) => ledger(m.id).set(now)));
}

/**
 * Every check due now. One run at a time: a doubled one leaves it to the
 * first (or they'd each send half of a linked set's email).
 */
export async function runHealthChecks(config: Config, auth: Auth, emulated: boolean, now = Date.now()) {
  const lock = config.db.child('healthChecks:running');
  const { committed } = await lock.transaction((since) => (since && now - since < LOCK_MS ? undefined : now));
  if (!committed) return;
  try {
    await checkAll(config, auth, emulated, now);
  } finally {
    await lock.remove();
  }
}

/** One competition's trouble doesn't stop the rest. */
async function checkAll(config: Config, auth: Auth, emulated: boolean, now: number) {
  const seen = new Set<string>();
  for (const [id, competition] of Object.entries(await nearby(config.db, now))) {
    if (seen.has(id)) continue;
    try {
      const unit = await unitOf(config.db, id, competition);
      [id, ...unit.members.map((m) => m.id)].forEach((cid) => seen.add(cid));
      await runUnit(config, auth, emulated, unit, now);
    } catch (err) {
      console.error(`competition checks for ${id} failed`, err);
    }
  }
}
