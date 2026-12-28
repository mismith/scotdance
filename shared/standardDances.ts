// The standard dances, as competition setup offers them (Manage › Dances ›
// Add common dances), and the other ways organisers type them: "FLING",
// "S.T", "Half Hullachan (4)". One list for everything that needs to know a
// dance is a standard one: setup's presets, System admin › Cleanup › Dances,
// and grouping a dancer's results by dance.
//
// A name only matches when it's the whole dance, nothing else: "Trophy
// Fling", "Special Jig" and "Highland Fling Championship" are events of
// their own and stay as typed, as do choreographies and awards.

export interface StandardDance {
  name: string
  shortName?: string
  /** Each preset's usual steps (a dance can have more than one). */
  steps?: string[]
  /** Other ways it's typed, beyond its short name, as `key` makes them. */
  aka?: string[]
}

export const STANDARD_DANCES: StandardDance[] = [
  {
    name: 'Pas de basques',
    shortName: 'PDB',
    aka: ['pas de basque', 'pas de bas', 'pas de baques', 'pdbs', 'pdbas', '16 pas de basques', '16 pas de basque', '16 pdb', '16 pdbs'],
  },
  { name: 'Pas de basques & High Cuts', shortName: 'PDB/HC' },
  { name: 'Highland Fling', shortName: 'Fling', steps: ['4', '6'] },
  { name: 'Sword Dance', shortName: 'Sword', steps: ['2+1', '3+1'] },
  { name: 'Seann Triubhas', shortName: 'ST', steps: ['3+1', '4+2'], aka: ['triubhas'] },
  {
    name: 'Strathspey & Highland Reel',
    shortName: 'Reel',
    steps: ['2+2'],
    aka: ['highland reel', 'strathspey & reel'],
  },
  {
    name: 'Strathspey & Highland Reel & Half Tulloch',
    shortName: 'Reel & ½ Tulloch',
    steps: ['2+4'],
  },
  {
    name: 'Strathspey & Half Tulloch',
    shortName: '½ Tulloch',
    aka: ['strathspey & half reel of tulloch'],
  },
  // Without the strathspey: programmes run both. "Hullachan" alone and the
  // Reel of Tulloch could be the half or the full one, so they stay as typed.
  {
    name: 'Half Tulloch',
    aka: ['half tulloch reel', 'half reel of tulloch', 'half r of tulloch'],
  },
  {
    name: 'Barracks Johnnie',
    shortName: 'Johnnie',
    steps: ['4'],
    aka: ['barracks', 'wilt thou go to barracks johnnie', 'wilt thou go to the barracks johnnie'],
  },
  { name: 'Highland Laddie', shortName: 'Laddie', steps: ['4'] },
  { name: 'Scottish Lilt', shortName: 'Lilt', steps: ['4'] },
  {
    name: 'Flora MacDonald’s Fancy',
    shortName: 'Flora',
    steps: ['4'],
    aka: ['flora macdonald fancy', 'flora macdonald'],
  },
  { name: 'Village Maid', steps: ['4'] },
  { name: 'Blue Bonnets', steps: ['4'] },
  { name: 'Earl of Errol', shortName: 'Earl', steps: ['4'], aka: ['earl or errol'] },
  { name: 'Scotch Measure', steps: ['4'] },
  { name: 'Irish Jig', shortName: 'Jig', steps: ['3+1', '4+1'] },
  { name: 'Sailors Hornpipe', shortName: 'Hornpipe', steps: ['4'] },
  { name: 'Broadsword' },
  { name: 'Choreography' },
]

// Misspellings and other spellings, word by word, after `key` lowers the case.
const WORDS: Record<string, string> = {
  truibhas: 'triubhas',
  tribuhas: 'triubhas',
  sean: 'seann',
  hullachan: 'tulloch',
  hulluchan: 'tulloch',
  hullochan: 'tulloch',
  hullchan: 'tulloch',
  johnny: 'johnnie',
  johhnie: 'johnnie',
  ladddie: 'laddie',
  bonnetts: 'bonnets',
  villiage: 'village',
  mcdonalds: 'macdonalds',
  macdonalds: 'macdonalds',
  stathepsy: 'strathspey',
  highcuts: 'high cuts',
  hicuts: 'high cuts',
  hc: 'high cuts',
  hcs: 'high cuts',
}

/**
 * A name reduced to what tells dances apart: lower case, no apostrophes or
 * full stops, "and"/"+"/"w/" as "&", "1/2" as "half", the usual misspellings
 * fixed. "PDB'S & HIGHCUTS" and "Pas de Basques and High cuts" both key as
 * "pdbs & high cuts".
 */
export function key(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’‘`.]/g, '')
    .replace(/h\/c/g, 'hc')
    .replace(/\s*(?:\band\b|\+|w\/|\/)\s*/g, ' & ')
    .replace(/(?:^|\s)(?:1\s*&\s*2|½)\s*/g, ' half ')
    .replace(/&/g, ' & ')
    .split(/[\s,?]+/)
    .filter(Boolean)
    .map((w) => WORDS[w] ?? w)
    .join(' ')
    .replace(/^pdbs? & /, 'pas de basques & ')
    .replace(/^pas de bas(?:ques?)? & /, 'pas de basques & ')
    .replace(/^pdbas & /, 'pas de basques & ')
}

// A dance's name before anything else's other names, so "Half Tulloch" is
// that dance and not the short name of Strathspey & Half Tulloch.
const BY_KEY = new Map<string, StandardDance>()
for (const names of [(d: StandardDance) => [d.name], (d: StandardDance) => d.aka ?? [], (d: StandardDance) => [d.shortName ?? '']])
  for (const d of STANDARD_DANCES) for (const k of names(d)) if (k && !BY_KEY.has(key(k))) BY_KEY.set(key(k), d)

/** Steps written into a name: "Fling (4)", "Sword (2&1)", "S.T (3&1)". */
const STEPS_IN_NAME = /\s*\((\d+(?:\s*[&+]\s*\d+)?)\)\s*$/

// A count of steps (or parts), or two joined by & or +, bracketed or not:
// "4 steps", "(4)", "3 & 1", "2+4 parts". Anything else ("4X", "Intro & 8
// Bars", "4 and 5") says something more, so it stays as typed.
const STEPS = /^\(?\s*(\d+)\s*(?:[&+]\s*(\d+)\s*)?(?:steps?|parts?)?\s*\)?$/i

/**
 * Steps as Add common dances writes them: "4", "3+1". "3 & 1", "3&1",
 * "4 steps", "(4)" and "8 parts" are other ways of writing the same; anything
 * else is kept as typed (trimmed).
 */
export function tidySteps(steps: unknown): string {
  const raw = typeof steps === 'string' || typeof steps === 'number' ? String(steps).trim() : ''
  const m = raw.match(STEPS)
  return m ? (m[2] ? `${m[1]}+${m[2]}` : m[1]!) : raw
}

/**
 * The standard dance a name is, with any steps it carries ("Fling (4)" is the
 * Highland Fling in 4 steps, "S.T (3&1)" the Seann Triubhas in 3+1), or null
 * for anything else.
 */
export function standardDance(name: unknown): { dance: StandardDance; steps?: string } | null {
  const raw = typeof name === 'string' ? name.trim() : ''
  if (!raw) return null
  const steps = raw.match(STEPS_IN_NAME)?.[1]
  const dance = BY_KEY.get(key(steps ? raw.replace(STEPS_IN_NAME, '') : raw))
  return dance ? { dance, ...(steps ? { steps: tidySteps(steps) } : {}) } : null
}

/**
 * Whether a typed name is this dance (given as its label, "Fling (4)"): the same standard dance, and the same
 * steps when the typed name carries any. "Highland Fling" is "Fling (4)"; "Fling (6)" is not.
 */
export function isSameDance(typed: string, label: string): boolean {
  const t = standardDance(typed)
  const d = t && standardDance(label)
  return !!d && d.dance === t.dance && (!t.steps || t.steps === d.steps)
}

/** What two spellings of one dance share: the standard dance (or the name's `key`) and the steps */
export function danceKey(name: unknown, steps?: unknown): string {
  const raw = typeof name === 'string' ? name.trim() : ''
  const inName = raw.match(STEPS_IN_NAME)?.[1]
  const bare = inName ? raw.replace(STEPS_IN_NAME, '') : raw
  return `${standardDance(bare)?.dance.name ?? key(bare)}|${tidySteps(steps) || tidySteps(inName)}`
}

/** A name with its steps typed into it and none beside it: "Sword (2&1)" is the name "Sword", steps "2&1" */
export function stepsInName(name: unknown): { name: string; steps: string } | null {
  const raw = typeof name === 'string' ? name.trim() : ''
  const m = raw.match(STEPS_IN_NAME)
  return m ? { name: raw.replace(STEPS_IN_NAME, ''), steps: m[1]!.replace(/\s+/g, '') } : null
}

/**
 * A sheet's plain "Reel" (or "Highland Reel"): a name of Strathspey & Highland Reel said without its strathspey,
 * which scrutineers print for whichever reel an age group dances.
 */
export function saysReel(typed: string): boolean {
  return standardDance(typed)?.dance.name === 'Strathspey & Highland Reel' && !key(typed).includes('strathspey')
}

/** Whether a dance is a reel of some kind: Strathspey & Highland Reel, Strathspey & Half Tulloch, Reel of Tulloch */
export function isReel(label: string): boolean {
  return /\b(?:reel|tulloch)\b/.test(key(label))
}
