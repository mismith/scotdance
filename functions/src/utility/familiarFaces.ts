// Telling apart two dancers who share a name (ADR 0021): you're known by the
// company you keep. Dancers move up through the age groups with the same
// rivals for years, so whose entry it is shows in who else is in it.
//
// Pure, so it can be tested on its own (web/src/lib/__tests__).

import { isTeam, memberName, teamMembers } from './entries';
import { linkableMember, personName } from './personName';
import { normalizeName } from './normalize';

type Row = Record<string, unknown> | null | undefined;
export type Rows = Record<string, Row> | null | undefined;

/** One person's entries at one competition, and who else was there. */
export interface Outing {
  competitionId: string
  /** `{competitionId}:{entryId}[:{memberKey}]`, as on a profile. */
  keys: string[]
  /** Who else was in their age groups. */
  rivals: Set<string>
  /** Who else was at the competition. */
  crowd: Set<string>
}

/** The people in a row, by normalised name, with a team member's key. */
function peopleIn(row: Row): Array<{ name: string, member: string | null }> {
  if (!row || typeof row !== 'object') return [];
  if (!isTeam(row)) return [{ name: normalizeName(personName(row)), member: null }];
  return teamMembers(row).filter(([, m]) => linkableMember(m))
    .map(([member, m]) => ({ name: normalizeName(memberName(m)), member }));
}

/**
 * The entries under one name at a competition, sorted into outings: entries
 * with the same number are one person (someone in two age groups), other
 * numbers may be two people. A team's number is the team's, so its member
 * goes with the only dancer of that name, if there is just one.
 */
export function outingsAt(competitionId: string, rows: Rows, name: string): Outing[] {
  const groups = new Map<string, Set<string>>();
  const crowd = new Set<string>();
  const byNumber = new Map<string, { keys: string[], groups: string[] }>();
  const inTeams: Array<{ key: string, group: string }> = [];
  for (const [id, row] of Object.entries(rows ?? {})) {
    const group = String(row?.groupId ?? '');
    for (const { name: who, member } of peopleIn(row)) {
      if (who === name) {
        const key = [competitionId, id, member].filter(Boolean).join(':');
        if (member) inTeams.push({ key, group });
        else {
          const number = String(row?.number ?? '').trim() || `entry ${id}`;
          const own = byNumber.get(number) ?? { keys: [], groups: [] };
          own.keys.push(key);
          own.groups.push(group);
          byNumber.set(number, own);
        }
      } else if (who.includes(' ')) {
        // First names alone are nobody in particular.
        crowd.add(who);
        if (group) groups.set(group, (groups.get(group) ?? new Set()).add(who));
      }
    }
  }
  const found = [...byNumber.values()];
  for (const { key, group } of inTeams) {
    if (found.length === 1) {
      found[0].keys.push(key);
      found[0].groups.push(group);
    } else found.push({ keys: [key], groups: [group] });
  }
  return found.map(({ keys, groups: own }) => ({
    competitionId,
    keys,
    rivals: new Set(own.flatMap((g) => [...(groups.get(g) ?? [])])),
    crowd,
  }));
}

function shared(a: Set<string>, b: Set<string>): number {
  const [small, big] = a.size < b.size ? [a, b] : [b, a];
  let n = 0;
  for (const x of small) if (big.has(x)) n += 1;
  return n;
}

/** How alike two outings are: rivals in common, then the crowd (0 to 1). */
type Likeness = [number, number];
const likeness = (a: Outing, b: Outing): Likeness => [
  shared(a.rivals, b.rivals),
  shared(a.crowd, b.crowd) / Math.sqrt(a.crowd.size * b.crowd.size || 1),
];
const compare = (a: Likeness, b: Likeness) => a[0] - b[0] || a[1] - b[1];

/**
 * Whose outing it is: the person who has met the most of its rivals, or if
 * that's even, the most of its crowd. Null when it's even both ways.
 */
export function whose(outing: Outing, people: Map<string, Outing[]>): string | null {
  for (const who of ['rivals', 'crowd'] as const) {
    const scores = [...people].map(([id, outings]) => {
      const met = new Set(outings.flatMap((o) => [...o[who]]));
      return { id, n: shared(outing[who], met) };
    }).sort((a, b) => b.n - a.n);
    if (scores.length && scores[0].n > (scores[1]?.n ?? 0)) return scores[0].id;
  }
  return null;
}

/**
 * Sort one profile's outings between two people, from the ones marked as
 * someone else's. The first person starts from the outing least like those;
 * then the most certain outing left goes, over and over, to whoever has an
 * outing more like it. Returns the outings that are the someone else's.
 */
export function sortFrom(outings: Outing[], marked: Set<Outing>): Set<Outing> {
  const other = new Set(outings.filter((o) => marked.has(o)));
  const left = new Set(outings.filter((o) => !marked.has(o)));
  if (!other.size || !left.size) return other;

  const best = new Map([...left].map((o) => [o, { first: [0, 0] as Likeness, other: [0, 0] as Likeness }]));
  const add = (o: Outing, side: 'first' | 'other') => {
    for (const x of left) {
      const like = likeness(x, o);
      const b = best.get(x)!;
      b[side] = [Math.max(b[side][0], like[0]), Math.max(b[side][1], like[1])];
    }
  };
  for (const o of other) add(o, 'other');
  const start = [...left].sort((a, b) => compare(best.get(a)!.other, best.get(b)!.other))[0];
  left.delete(start);
  add(start, 'first');

  while (left.size) {
    let next: Outing | null = null;
    let margin = -1;
    for (const o of left) {
      const b = best.get(o)!;
      const m = Math.abs(b.first[0] - b.other[0]) + Math.abs(b.first[1] - b.other[1]);
      if (m > margin) {
        margin = m;
        next = o;
      }
    }
    const b = best.get(next!)!;
    const side = compare(b.other, b.first) > 0 ? 'other' : 'first';
    left.delete(next!);
    if (side === 'other') other.add(next!);
    add(next!, side);
  }
  return other;
}
