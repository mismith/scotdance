import { HttpsError } from 'firebase-functions/v2/https';
import type { Reference } from 'firebase-admin/database';
import { createAggregator } from './utility/aggregate';
import { ensureAdmin } from './utility/competition';
import { dancerAggregator } from './utility/entityConfigs';
import { outingsAt, sortFrom, whose, type Outing } from './utility/familiarFaces';
import type { Split } from './utility/namesakes';
import { getPostmark } from './utility/email';
import { accountOf, adminSite, appModel, sendOptions, sentFrom, type Accounts } from './utility/emailModel';
import { oneAddress } from './utility/recipients';

// Dancers who share a name (ADR 0021). Someone following Lauren says "Not my
// Lauren" about a competition on her profile:
//
//   dancers:mixups/{dancerId}/{uid}/{competitionId} = when
//
// which changes nothing. System admin › Shared names sorts the profile's
// entries between two people from the one marked, a system admin corrects
// it, and approving writes dancers:split (utility/namesakes.ts) and moves
// the entries. The same page moves an entry that later lands on the wrong one.

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const NEW = 'new';

const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');

type Marks = Record<string, Record<string, number>>;
interface Appearance { competitionId: string, location?: string | null, number?: number | null, title?: string | null }

/** Everyone who goes by a dancer's name, and their entries. */
async function peopleOf(db: Reference, dancerId: unknown) {
  if (typeof dancerId !== 'string' || !ID.test(dancerId)) throw new HttpsError('invalid-argument', 'Which dancer?');
  const read = async (path: string) => (await db.child(path).get()).val();
  const dancer = await read(`dancers/${dancerId}`);
  if (!dancer?._identity) throw new HttpsError('not-found', 'This dancer isn’t at any competition any more.');
  const key = dancer._identity as string;
  const split = await read(`dancers:split/${key}`) as Split | null;
  const ids = split ? Object.keys(split.people) : [dancerId];
  const profiles = await Promise.all(ids.map((id) => (id === dancerId ? dancer : read(`dancers/${id}`))));
  /** Whose each entry is now. */
  const holder = new Map<string, string>();
  const appearances = new Map<string, Appearance>();
  profiles.forEach((p, i) => {
    for (const [entry, a] of Object.entries((p?.appearances ?? {}) as Record<string, Appearance>)) {
      holder.set(entry, ids[i]);
      appearances.set(entry, a);
    }
  });
  return { key, name: text(dancer.name), split, ids, holder, appearances, read };
}

/** One competition someone of the name was at, and whose it is. */
export interface NamesakeOuting {
  entries: string[]
  competitionId: string
  competition: string
  date: string
  /** Where it was. */
  place: string
  /** Where the dancer was entered from, as typed. */
  from: string
  groups: string[]
  number: number | null
  /** Whose it is now. */
  person: string
  /** Whose it looks to be: a dancer's id, or 'new' for someone with no profile yet. */
  proposed: string
  marked: boolean
}
export interface Namesakes {
  name: string
  people: Array<{ id: string, followers: number }>
  outings: NamesakeOuting[]
}

export function getOnReviewNamesakes(db: Reference) {
  return async (data: { dancerId?: unknown } | null, ctx: unknown): Promise<Namesakes> => {
    await ensureAdmin(ctx, db);
    const { key, name, ids, holder, appearances, read } = await peopleOf(db, data?.dancerId);

    const competitionIds = [...new Set([...appearances.values()].map((a) => a.competitionId))];
    const outings: Outing[] = [];
    const rows: Record<string, any> = {};
    const sections: Record<string, { groups: any, categories: any }> = {};
    const competitions: Record<string, any> = {};
    await Promise.all(competitionIds.map(async (id) => {
      const [meta, dancers, groups, categories] = await Promise.all([
        read(`competitions/${id}`),
        ...['dancers', 'groups', 'categories'].map((section) => read(`competitions:data/${id}/${section}`)),
      ]);
      competitions[id] = meta;
      rows[id] = dancers;
      sections[id] = { groups, categories };
      for (const outing of outingsAt(id, dancers, key)) {
        const keys = outing.keys.filter((k) => holder.has(k));
        if (keys.length) outings.push({ ...outing, keys });
      }
    }));

    const marks = await Promise.all(ids.map(async (id) => (await read(`dancers:mixups/${id}`)) as Marks | null));
    const personOf = (o: Outing) => holder.get(o.keys[0])!;
    const marked = new Set(outings.filter((o) => (
      Object.values(marks[ids.indexOf(personOf(o))] ?? {}).some((m) => m[o.competitionId])
    )));

    // A name not split yet is sorted into two from the ones marked. One that
    // is has people to give a marked one to.
    const proposed = new Map(outings.map((o) => [o, personOf(o)]));
    if (ids.length === 1) for (const o of sortFrom(outings, marked)) proposed.set(o, NEW);
    else {
      for (const o of marked) {
        const others = new Map(ids.filter((id) => id !== personOf(o)).map((id) => [id, outings.filter((x) => personOf(x) === id)]));
        proposed.set(o, whose(o, others) ?? [...others.keys()][0]);
      }
    }

    const followers = await Promise.all(ids.map(async (id) => (await db.child(`dancers:followers/${id}`).get()).numChildren()));
    const groupName = (competitionId: string, groupId: unknown) => {
      const { groups, categories } = sections[competitionId];
      const group = groups?.[String(groupId)];
      return [categories?.[group?.categoryId]?.name, group?.name].map(text).filter(Boolean).join(' ');
    };
    return {
      name,
      people: ids.map((id, i) => ({ id, followers: followers[i] })),
      outings: outings.map((o) => {
        const c = competitions[o.competitionId];
        const own = o.keys.map((k) => appearances.get(k)!);
        return {
          entries: o.keys,
          competitionId: o.competitionId,
          competition: text(c?.name) || 'Untitled competition',
          date: (typeof c?.date === 'number' ? new Date(c.date).toISOString() : text(c?.date)).slice(0, 10),
          place: text(c?.location) || [c?.locality, c?.region].map(text).filter(Boolean).join(', '),
          from: own.map((a) => text(a.location)).find(Boolean) ?? '',
          groups: [...new Set(o.keys.map((k) => groupName(o.competitionId, rows[o.competitionId]?.[k.split(':')[1]]?.groupId)).filter(Boolean))],
          number: own.map((a) => a.number).find((n) => n != null) ?? null,
          person: personOf(o),
          proposed: proposed.get(o)!,
          marked: marked.has(o),
        };
      }).sort((a, b) => b.date.localeCompare(a.date)),
    };
  };
}

/** Move people's favourite (its colour, and whether its alerts are off) to another dancer. */
async function moveFollowers(db: Reference, uids: string[], from: string, to: string) {
  await Promise.all(uids.map(async (uid) => {
    const [mine, off, color] = await Promise.all([
      db.child(`users:favorites/${uid}/dancers`).get(),
      db.child(`users:alertsOff/${uid}/dancers/${from}`).get(),
      db.child(`users:dancerColors/${uid}/${from}`).get(),
    ]);
    const favourites = mine.val() ?? {};
    if (!favourites[from]) return;
    await db.update({
      [`users:favorites/${uid}/dancers/${from}`]: null,
      [`users:alertsOff/${uid}/dancers/${from}`]: null,
      [`users:dancerColors/${uid}/${from}`]: null,
      // Already following the other one too: that stays as it is.
      ...(!favourites[to] && {
        [`users:favorites/${uid}/dancers/${to}`]: favourites[from],
        [`users:alertsOff/${uid}/dancers/${to}`]: off.val(),
        [`users:dancerColors/${uid}/${to}`]: color.val(),
      }),
    });
  }));
}

interface SortInput {
  dancerId?: unknown
  /** Whose each entry is: a dancer's id, or 'new'. Ones left out stay put. */
  entries?: Record<string, unknown>
  /** The someone new keeps this profile and its followers; the rest get a new one. */
  swap?: unknown
}

/** Approve who's who: split a name, move entries between its people, or join them up again. */
export function getOnSortNamesakes(db: Reference) {
  const aggregator = createAggregator(db, dancerAggregator);
  return async (data: SortInput | null, ctx: unknown): Promise<{ people: string[] }> => {
    await ensureAdmin(ctx, db);
    const { key, split, ids, holder, read } = await peopleOf(db, data?.dancerId);
    const dancerId = data!.dancerId as string;

    const wanted = data?.entries && typeof data.entries === 'object' ? data.entries : {};
    const isNew = Object.values(wanted).includes(NEW);
    const swap = data?.swap === true && isNew && ids.length === 1;
    const newId = isNew ? db.child('dancers').push().key as string : null;
    const entries: Record<string, string> = {};
    for (const [entry, now] of holder) {
      const to = wanted[entry] ?? now;
      if (to !== NEW && !ids.includes(to as string)) throw new HttpsError('invalid-argument', 'That dancer has changed. Open the page again.');
      if (to === NEW) entries[entry] = swap ? dancerId : newId!;
      else entries[entry] = swap ? newId! : to as string;
    }
    const people = [...new Set(Object.values(entries))];
    if (isNew && !people.includes(newId!)) throw new HttpsError('invalid-argument', 'That dancer has changed. Open the page again.');
    if (isNew && people.length === 1) throw new HttpsError('invalid-argument', 'Leave at least one competition with each dancer.');
    if (!split && people.length === 1) throw new HttpsError('invalid-argument', 'Nothing to change.');

    // Everyone the name had stays in it while entries move, so nobody's id is
    // lost part way; run again, it carries on from wherever it stopped.
    const main = split?.main ?? dancerId;
    const everyone = Object.fromEntries([...ids, ...people].map((id) => [id, true as const]));
    // Entries decided before that nobody holds now (an unpublished
    // competition's) stay decided.
    await db.child(`dancers:split/${key}`).set({ main, people: everyone, entries: { ...split?.entries, ...entries } });
    // A family's request to hide the profile covers whoever was on it.
    const hidden = newId && await read(`dancers:hidden/${dancerId}`);
    if (hidden) await db.child(`dancers:hidden/${newId}`).set(hidden);
    await aggregator.applySplit(key);

    // "Not my Lauren" people followed the other one: they go with her.
    if (swap) {
      const mixups = (await read(`dancers:mixups/${dancerId}`)) ?? {};
      await moveFollowers(db, Object.keys(mixups), dancerId, newId!);
    }
    // Someone left with nothing was never a different person: joined up again
    // with whoever has their entries, followers too.
    const gone = ids.filter((id) => !people.includes(id));
    for (const id of gone) {
      const theirs = [...holder].filter(([, now]) => now === id).map(([entry]) => entries[entry]);
      const followers = Object.keys((await read(`dancers:followers/${id}`)) ?? {});
      await moveFollowers(db, followers, id, theirs[0] ?? people[0]);
    }
    if (gone.length) {
      const keeps = Object.fromEntries(people.map((id) => [id, true as const]));
      if (people.length > 1) {
        await db.child(`dancers:split/${key}`).update({ main: people.includes(main) ? main : people[0], people: keeps });
      } else {
        // One person again: a name like any other.
        await db.update({ [`dancers:split/${key}`]: null, [`dancers:index/${key}/people`]: null });
      }
    }
    if (people.length > 1) await aggregator.applySplit(key);

    await db.update(Object.fromEntries(ids.map((id) => [`dancers:mixups/${id}`, null])));
    return { people };
  };
}

interface Config {
  db: Reference
  name?: string
  description?: string
  email?: string
}

/** Someone said a profile has someone else on it: tell the system admin, whose reply goes to them. */
export function getOnMixupReported(config: Config, auth: Accounts) {
  const { db } = config;
  return async (snap: { val(): Record<string, number> | null }, ctx: { params: { dancerId: string, uid: string } }) => {
    const { dancerId, uid } = ctx.params;
    const count = Object.keys(snap.val() ?? {}).length;
    const name = text((await db.child(`dancers/${dancerId}/name`).get()).val());
    if (!count || !name) return;
    const account = await accountOf(auth, uid);
    const replyTo = oneAddress(account.email);
    const site = adminSite(sentFrom());
    try {
      await getPostmark().sendEmailWithTemplate({
        From: config.email,
        ReplyTo: replyTo ?? undefined,
        To: config.email,
        ...sendOptions('admin-shared-name'),
        TemplateModel: {
          app: appModel(config, site),
          name,
          competitions: count === 1 ? 'One competition' : `${count} competitions`,
          sender: { name: account.name || account.email, email: account.name ? account.email : null, replyTo },
          admin: { link: `${site.url}/admin/shared-names/${dancerId}` },
        },
      });
    } catch (err) {
      // System admin shows it either way.
      console.error('admin-shared-name email failed', err);
    }
  };
}
