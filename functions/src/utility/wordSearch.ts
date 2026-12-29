import { normalizeName } from './normalize';

// Search over a few thousand short texts (names, venues, towns), held in
// memory: every word asked for must begin one of an item's words, give or
// take a typo. Small enough to try them all, a millisecond or two a search.

export interface Searchable<T> {
  item: T;
  /** Each word, and what a match on it costs: 0 in the main field, a little more elsewhere. */
  words: Map<string, number>;
  /** The main field as normalised, for a match on all of it. */
  full: string;
}

export interface Match<T> {
  item: T;
  /** Lower is better. */
  cost: number;
}

// What a word costs beyond its field: as asked, begun, or a letter or two out.
const PREFIX = 1;
const TYPO = 10;
const MISSING = 100;

/** Words as asked for: "O'Brien" is one word, "Smith-Jones" two. */
export function wordsOf(text: string): string[] {
  return normalizeName(text.replace(/['’`]/g, '')).split(' ').filter(Boolean);
}

/** An item to search, its main field first. */
export function searchable<T>(item: T, fields: unknown[]): Searchable<T> {
  const words = new Map<string, number>();
  fields.forEach((field, i) => {
    if (typeof field !== 'string' && typeof field !== 'number') return;
    const text = String(field);
    // "O'Brien" is found as "obrien", "o brien", or "brien"; "Smith-Jones" as "smithjones" too.
    const all = [...wordsOf(text), ...normalizeName(text).split(' '), ...text.split(/\s+/).map((w) => normalizeName(w).replace(/ /g, ''))];
    for (const word of all) {
      if (word && !words.has(word)) words.set(word, i ? 0.1 : 0);
    }
  });
  return { item, words, full: wordsOf(String(fields[0] ?? '')).join(' ') };
}

/**
 * Typos allowed: two in a long word, one in a short one if there are others
 * to go by ("Eav Ross"). On its own a short word would match anything.
 */
const typosIn = (word: string, alone: boolean) => (word.length >= 6 ? 2 : word.length >= (alone ? 4 : 2) ? 1 : 0);

/**
 * How many letters `asked` is from the start of `word` (swapped neighbours
 * count once), or more than `most` if it's further than that.
 */
export function typosFromStart(asked: string, word: string, most: number): number {
  // No start of the word longer than this can be near enough.
  const w = word.slice(0, asked.length + most);
  if (w.length < asked.length - most) return most + 1;
  let before: number[] = [];
  let last = Array.from({ length: w.length + 1 }, (_, j) => j);
  for (let i = 1; i <= asked.length; i += 1) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= w.length; j += 1) {
      let d = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (asked[i - 1] === w[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && asked[i - 1] === w[j - 2] && asked[i - 2] === w[j - 1]) d = Math.min(d, before[j - 2] + 1);
      row.push(d);
      if (d < best) best = d;
    }
    if (best > most) return most + 1;
    before = last;
    last = row;
  }
  return Math.min(...last);
}

function costOf(asked: string, word: string, alone: boolean): number {
  if (asked === word) return 0;
  if (word.startsWith(asked)) return PREFIX;
  const most = typosIn(asked, alone);
  if (!most) return MISSING;
  const typos = typosFromStart(asked, word, most);
  return typos > most ? MISSING : typos * TYPO + PREFIX;
}

/**
 * The items that match `q`, best first; `tie` orders those that match as
 * well. Typos only count when nothing matches as typed, and leaving a word
 * out only when nothing matches them all.
 */
export function searchWords<T>(items: Iterable<Searchable<T>>, q: string, tie: (a: T, b: T) => number, partial = false): Match<T>[] {
  const asked = wordsOf(q).slice(0, 10);
  if (!asked.length) return [];
  const whole = asked.join(' ');
  // Many share a first name or a town: work each word out once.
  const costs = asked.map(() => new Map<string, number>());
  const found: Array<Match<T> & { rank: number }> = [];
  let bestRank = Infinity;
  for (const { item, words, full } of items) {
    const best = asked.map((word, i) => {
      let least = MISSING;
      for (const [w, field] of words) {
        let c = costs[i].get(w);
        if (c === undefined) {
          c = costOf(word, w, asked.length === 1);
          costs[i].set(w, c);
        }
        if (c < MISSING && c + field < least) least = c + field;
      }
      return least;
    });
    // All as typed, then all with typos, then the most words from the start, as typed.
    let used = best;
    let rank = Number(best.some((c) => c >= TYPO));
    if (best.includes(MISSING)) {
      if (!partial) continue;
      used = best.slice(0, best.findIndex((c) => c >= TYPO));
      if (!used.length) continue;
      rank = 1 + asked.length - used.length;
    }
    if (rank > bestRank) continue;
    bestRank = rank;
    let cost = used.reduce((sum, c) => sum + c, 0);
    // The whole name, then one that begins with it, then the words anywhere.
    if (full !== whole) cost += full.startsWith(whole) ? 0.02 : 0.05;
    found.push({ item, cost, rank });
  }
  return found
    .filter((m) => m.rank === bestRank)
    .sort((a, b) => a.cost - b.cost || tie(a.item, b.item))
    .map(({ item, cost }) => ({ item, cost }));
}
