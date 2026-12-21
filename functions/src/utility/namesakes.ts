import { outingsAt, whose, type Outing, type Rows } from './familiarFaces';

// Two dancers who share a name (ADR 0021). A system admin splits the name:
//
//   dancers:split/{normalised name} = {
//     main,                       whose the name's plain index entry is
//     people:  { [dancerId]: true },
//     entries: { "{competitionId}:{entryId}[:{memberKey}]": dancerId },
//   }
//
// New entries under the name are decided once, by familiar faces, and added
// to `entries`; from then on only a system admin moves them.

export interface Split {
  main: string
  people: Record<string, true>
  entries?: Record<string, string>
}

const rowsAt = async (db: any, competitionId: string): Promise<Rows> => (
  (await db.child(`competitions:data/${competitionId}/dancers`).get()).val()
);

/** Each person's outings, from the entries decided so far. */
export async function outingsOf(
  db: any,
  name: string,
  entries: Record<string, string>,
  { except }: { except?: string } = {},
): Promise<Map<string, Outing[]>> {
  const competitions = [...new Set(Object.keys(entries).map((k) => k.split(':')[0]))].filter((id) => id !== except);
  const found = await Promise.all(competitions.map(async (id) => outingsAt(id, await rowsAt(db, id), name)));
  const people = new Map<string, Outing[]>();
  for (const outing of found.flat()) {
    const id = outing.keys.map((k) => entries[k]).find(Boolean);
    if (id) people.set(id, [...(people.get(id) ?? []), outing]);
  }
  return people;
}

/** Whose a new entry under a split name is, by who else is dancing. */
export async function whoseEntry(db: any, name: string, split: Split, entry: string): Promise<string | null> {
  const [competitionId] = entry.split(':');
  const outing = outingsAt(competitionId, await rowsAt(db, competitionId), name).find((o) => o.keys.includes(entry));
  if (!outing) return null;
  const entries = Object.fromEntries(Object.entries(split.entries ?? {}).filter(([, id]) => split.people[id]));
  // Their other entry here (the same number in another age group) is already someone's.
  const already = outing.keys.map((k) => entries[k]).find(Boolean);
  return already ?? whose(outing, await outingsOf(db, name, entries, { except: competitionId }));
}
