import type { Reference } from 'firebase-admin/database';
import { PUBLISH_LATE_MS, clockInstant, clockText, publishClock } from '../../shared/publishTime';
import { linkOf } from './links';
import { competitionDay, competitionZone } from './notifications';
import { getPostmark } from './utility/email';
import { V4_SITE, appModel, sendOptions, sentFrom, summary } from './utility/emailModel';
import { oneAddress } from './utility/recipients';

// A competition publishes itself at the time its organiser picked (ADR 0024),
// and its admins are emailed that it did. Nothing here ever picks a time:
// without a `publishTime` a competition only publishes by its switch.
//
//   competitions/{id}/publishTime = 'night' | 'morning' | 'YYYY-MM-DDTHH:mm'
//   competitions/{id}/publishZone = 'America/Edmonton'
//                                    the organiser's time zone, for one that isn't on the map
//   publishTimes:sending/{id} = { at, kind, to: { [uid]: at } }
//                                    emails on their way: a run that dies is picked up by the next
//   publishTimes:reminded/{id} = at  the time its no-dancers reminder was about
//   publishTimes:running = at        while a run is going
//
// Publishing takes the time away in the same write, so it can only happen
// once: unpublish it afterwards and it stays unpublished. Publishing or
// unlisting by hand takes it away too (clearPublishTime).

/** Most of them are here, for one with no coordinates and no zone. */
const FALLBACK_ZONE = 'America/Toronto';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** A run that crashed holds the lock no longer than this (they time out after 5 minutes). */
const LOCK_MS = 10 * 60 * 1000;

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
/** published: it went up. missed: it had no dancers, so it didn't. remind: a day to go, and no dancers yet. */
type Kind = 'published' | 'missed' | 'remind';
interface Sending {
  /** The time picked, as an instant and in words. */
  at: number;
  when: string;
  /** Until it's known how it went. */
  kind?: Kind;
  to?: Record<string, number>;
}

const val = async (db: Reference, path: string): Promise<Json> => (await db.child(path).get()).val();

function zoneOf(competition: Json): string {
  const { publishZone } = competition ?? {};
  const own = competitionZone(competition);
  if (own) return own;
  try {
    if (typeof publishZone === 'string') return new Intl.DateTimeFormat('en-CA', { timeZone: publishZone }).resolvedOptions().timeZone;
  } catch {
    // Not a zone.
  }
  return FALLBACK_ZONE;
}

/** When a competition is set to publish itself: the instant, and that time in words. Null if it isn't, or can't. */
export function publishAt(competition: Json): { at: number; when: string } | null {
  // Only a listed one waiting to be published has a time.
  if (competition?.published === true || competition?.listed !== true) return null;
  const zone = zoneOf(competition);
  const clock = publishClock(competition.publishTime, competitionDay(competition.date, zone));
  const at = clock && clockInstant(clock, zone);
  return at ? { at, when: clockText(clock, { locale: 'en-US' }) } : null;
}

const isDue = (at: number, now: number) => now >= at && now - at < PUBLISH_LATE_MS;

const withoutTime = (competition: Json) => ({ ...competition, publishTime: null, publishZone: null });

/** Published or unlisted by hand: any time it had is off. (From the triggers on `published` and `listed`.) */
export async function clearPublishTime(db: Reference, competitionId: string) {
  const ref = db.child(`competitions/${competitionId}`);
  if ((await ref.child('publishTime').get()).exists()) await ref.update({ publishTime: null, publishZone: null });
}

/** It, and the linked ones that publish when it does (they take Listed and Published from it, ADR 0007). */
async function together(db: Reference, id: string): Promise<string[]> {
  const link = await linkOf(db, id);
  if (link?.primary !== id) return [id];
  const others = link.members.filter((m) => m !== id);
  const follows = await Promise.all(others.map((m) => val(db, `competitionLinks:sync/${m}/visibility`)));
  return [id, ...others.filter((_, i) => follows[i] === true)];
}

async function anyDancers(db: Reference, ids: string[]): Promise<boolean> {
  const found = await Promise.all(ids.map(async (id) => (await db.child(`competitions:data/${id}/dancers`).orderByKey().limitToFirst(1).get()).exists()));
  return found.includes(true);
}

// --- Emails to its admins

const nameOf = (competition: Json) => String(competition?.name ?? '').trim() || 'Your competition';

/** What the email says. `linked` is how many others go with it. */
export function emailWords(name: string, linked: number, kind: Kind, when: string) {
  const several = linked > 0;
  const title = several ? `${name} and ${linked} linked ${linked === 1 ? 'competition' : 'competitions'}` : name;
  const [is, has, was] = several ? ['are', 'have', 'weren’t'] : ['is', 'has', 'wasn’t'];
  const [it, its] = several ? ['They', 'their'] : ['It', 'its'];
  switch (kind) {
    case 'published': return {
      heading: `${title} ${is} published`,
      body: `As planned, the dancers and schedule went up ${when}. Everyone can see them now.`,
      after: 'Not ready after all? Switch off Published in Manage.',
      button: 'See it',
    };
    case 'remind': return {
      heading: `${title} ${has} no dancers yet`,
      body: `${it}’${several ? 're' : 's'} set to be published ${when}, but there’s nobody on ${its} dancer list. If it’s still empty then, nothing is published.`,
      after: 'Need longer? Pick another time in Manage.',
      button: 'Add dancers',
    };
    case 'missed': return {
      heading: `${title} ${was} published`,
      body: `${it} ${several ? 'were' : 'was'} set to be published ${when}, but there was nobody on ${its} dancer list.`,
      after: 'Once they’re in, switch on Published in Manage.',
      button: 'Add dancers',
    };
  }
}

function modelFor(config: Config, id: string, competition: Json, linked: number, { kind, when }: Required<Pick<Sending, 'kind' | 'when'>>) {
  const site = sentFrom(V4_SITE);
  const name = nameOf(competition);
  const page = `${site.url}/competitions/${id}`;
  const { heading, body, after, button } = emailWords(name, linked, kind, when);
  return {
    app: appModel(config, site),
    competition: { name },
    summary: summary(competition),
    heading,
    body,
    after,
    published: kind === 'published',
    button: { label: button, link: kind === 'published' ? `${page}/info` : `${page}/manage/dancers` },
  };
}

const ALIAS = 'publish-time';

/** Postmark won't deliver to this address (it bounced before, or isn't one): trying again won't help. */
const undeliverable = (err: Json) => err?.code === 406 || err?.code === 300;

/** Emails one admin, once. False when it should be tried again. */
async function emailAdmin(config: Config, auth: Auth, emulated: boolean, uid: string, claim: Reference, model: Json, now: number): Promise<boolean> {
  // Claimed before it's sent: a run that dies in between sends none, never two.
  const { committed } = await claim.transaction((at: Json) => (at ? undefined : now));
  if (!committed) return true;
  try {
    const user = await auth.getUser(uid);
    const to = user.disabled ? null : oneAddress(user.email);
    if (!to) return true;
    // Nothing leaves an emulator: it's written down instead.
    if (emulated) await config.db.child('publishTimes:log').push().set({ to, alias: ALIAS, model, at: now });
    else await getPostmark().sendEmailWithTemplate({ From: config.email, To: to, ...sendOptions(ALIAS), TemplateModel: model });
    return true;
  } catch (err: Json) {
    if (err?.code === 'auth/user-not-found' || undeliverable(err)) return true;
    console.error(`${ALIAS} email failed`, err);
    await claim.set(null);
    return false;
  }
}

/** Emails everyone who runs it (and those publishing with it). What fails is left for the next run. */
async function sendEmails(config: Config, auth: Auth, emulated: boolean, id: string, sending: Sending & { kind: Kind }, now: number) {
  const { db } = config;
  const ref = db.child(`publishTimes:sending/${id}`);
  const competition = await val(db, `competitions/${id}`);
  if (!competition) return ref.remove();
  const ids = await together(db, id);
  const admins = new Set<string>();
  for (const cid of ids) {
    const users = (await val(db, `competitions:permissions/${cid}/users`)) ?? {};
    for (const [uid, on] of Object.entries(users)) if (on === true) admins.add(uid);
  }
  const model = modelFor(config, id, competition, ids.length - 1, sending);
  const sent: boolean[] = [];
  for (const uid of admins) sent.push(await emailAdmin(config, auth, emulated, uid, ref.child(`to/${uid}`), model, now));
  if (sent.every(Boolean)) await ref.remove();
  return undefined;
}

/** What an earlier run started and didn't finish. */
async function finish(config: Config, auth: Auth, emulated: boolean, id: string, sending: Sending, now: number) {
  const { db } = config;
  const ref = db.child(`publishTimes:sending/${id}`);
  // Too late to be news.
  if (!(now - sending.at < DAY_MS)) return ref.remove();
  let { kind } = sending;
  if (!kind) {
    // It stopped around publishing. With its time still there, it hadn't: this run does it.
    const competition = await val(db, `competitions/${id}`);
    if (!competition || competition.publishTime) return ref.remove();
    kind = competition.published === true ? 'published' : 'missed';
    await ref.child('kind').set(kind);
  }
  return sendEmails(config, auth, emulated, id, { ...sending, kind }, now);
}

// --- Publishing

async function publish(config: Config, auth: Auth, emulated: boolean, id: string, now: number) {
  const { db } = config;
  const ids = await together(db, id);
  const dancers = await anyDancers(db, ids);
  const ref = db.child(`competitions/${id}`);
  const before = publishAt(await ref.get().then((s) => s.val()));
  if (!before || !isDue(before.at, now)) return;
  const sending = db.child(`publishTimes:sending/${id}`);
  await sending.set(before);

  // The time is checked again and taken away in the write that publishes it:
  // changed, unlisted or published by someone meanwhile, and nothing happens.
  const { committed, snapshot } = await ref.transaction((competition: Json) => {
    if (!competition) return competition;
    if (publishAt(competition)?.at !== before.at) return undefined;
    // With no dancers there's nothing to show: it stays as it is, and its admins hear.
    return dancers ? { ...withoutTime(competition), published: true, listed: true } : withoutTime(competition);
  });
  if (!committed || !snapshot.exists()) {
    await sending.remove();
    return;
  }
  const kind: Kind = dancers ? 'published' : 'missed';
  await sending.child('kind').set(kind);
  await sendEmails(config, auth, emulated, id, { ...before, kind }, now);
}

/** A day to go and no dancers yet: its admins are reminded, once for each time picked. */
async function remind(config: Config, auth: Auth, emulated: boolean, id: string, set: { at: number; when: string }, now: number) {
  const { db } = config;
  if (await anyDancers(db, await together(db, id))) return;
  const { committed } = await db.child(`publishTimes:reminded/${id}`).transaction((at: Json) => (at === set.at ? undefined : set.at));
  if (!committed) return;
  await db.child(`publishTimes:sending/${id}`).set({ ...set, kind: 'remind' });
  await sendEmails(config, auth, emulated, id, { ...set, kind: 'remind' }, now);
}

async function runAll(config: Config, auth: Auth, emulated: boolean, now: number) {
  const { db } = config;
  // One competition's trouble doesn't stop the rest.
  const each = async (id: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (err) {
      console.error(`publish time for ${id} failed`, err);
    }
  };
  for (const [id, sending] of Object.entries((await val(db, 'publishTimes:sending')) ?? {})) {
    await each(id, () => finish(config, auth, emulated, id, sending as Sending, now));
  }
  // Every one with a time: only the few waiting to publish.
  const waiting = (await db.child('competitions').orderByChild('publishTime').startAt('').get()).val() ?? {};
  for (const [id, competition] of Object.entries(waiting)) {
    await each(id, async () => {
      const set = publishAt(competition);
      if (!set) return;
      const toGo = set.at - now;
      // (Two hours to catch it in, so a time picked with less than a day to go doesn't send one at once.)
      const remindNow = toGo <= DAY_MS && toGo > DAY_MS - 2 * HOUR_MS;
      if (!remindNow && !isDue(set.at, now)) return;
      // One that takes Published from its linked main one publishes when that does.
      if ((await val(db, `competitionLinks:sync/${id}/visibility`)) === true) return;
      await (remindNow ? remind(config, auth, emulated, id, set, now) : publish(config, auth, emulated, id, now));
    });
  }
}

/** Publishes what's due. One run at a time: a doubled one leaves it to the first. */
export async function runPublishTimes(config: Config, auth: Auth, emulated: boolean, now = Date.now()) {
  const lock = config.db.child('publishTimes:running');
  const { committed } = await lock.transaction((since: Json) => (since && now - since < LOCK_MS ? undefined : now));
  if (!committed) return;
  try {
    await runAll(config, auth, emulated, now);
  } finally {
    await lock.remove();
  }
}
