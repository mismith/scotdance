// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// searchAll from memory: the same answers the apps read, found in the indexes
// the database keeps, and each person only what they may see.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

// CI's unit tests don't install the functions' own dependencies.
vi.mock('../../../../functions/src/utility/typesense', () => ({}))

const { getOnMemorySearch } = await import('../../../../functions/src/memorySearch')
const { searchable, searchWords, typosFromStart } = await import('../../../../functions/src/utility/wordSearch')

let data: Record<string, Json>
let watchers: Record<string, (snap: Json) => void>
let reads: string[]
let offline: number
let answering: boolean

const snap = (path: string) => ({ val: () => data[path] ?? null })
const db = {
  child: (path: string) => ({
    get: async () => {
      reads.push(path)
      if (!answering) await new Promise(() => {})
      return snap(path)
    },
    on: (_event: string, ok: (s: Json) => void) => {
      watchers[path] = ok
      ok(snap(path))
    },
  }),
  database: {
    goOffline: () => { offline += 1 },
    goOnline: () => { answering = true },
  },
}
function set(path: string, value: Json) {
  data[path] = value
  watchers[path]?.(snap(path))
}

const signedIn = (uid: string) => ({ auth: { uid } })
const names = (r: Json) => (r?.grouped_hits ?? []).map((g: Json) => g.group_key[0])
const ids = (r: Json) => (r?.hits ?? []).map((h: Json) => h.document.id)

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-29T12:00:00Z') })
  watchers = {}
  reads = []
  offline = 0
  answering = true
  data = {
    'competitions:published': { past: true, last: true, soon: true },
    'competitions:listed': { past: true, last: true, soon: true, later: true },
    competitions: {
      past: { name: 'Fraser Games', venue: 'Town Hall', locality: 'Calgary', region: 'Alberta', country: 'Canada', date: '2024-06-01', listed: true, published: true, organisations: { o1: true, o2: false } },
      last: { name: 'Fraser Games', venue: 'Town Hall', locality: 'Calgary', region: 'Alberta', country: 'Canada', date: '2026-06-01', listed: true, published: true, organisations: { o1: true } },
      later: { name: 'Fraser Games', venue: 'Arena', locality: 'Calgary', date: '2027-08-01', listed: true, email: 'someone@example.test' },
      soon: { name: 'Fraser Games', venue: 'Town Hall', locality: 'Calgary', date: '2027-06-01', listed: true, published: true },
      hall: { name: 'Hidden Games', venue: 'Secret Hall', date: '2027-01-01' },
      venue: { name: 'Winter Classic', venue: 'Fraser Centre', date: '2027-01-01' },
    },
    'dancers:index': {
      'isla macdonald': { id: 'a', name: 'Isla MacDonald', location: 'Calgary, AB', image: 'x.jpg', appearanceCount: 9 },
      'isla macdonell': { id: 'b', name: 'Isla MacDonell', appearanceCount: 2 },
      'niamh o brien': { id: 'c', name: 'Niamh O’Brien', appearanceCount: 1 },
      'eve smith jones': { id: 'd', name: 'Eve Smith-Jones', appearanceCount: 1 },
    },
    'judges:index': { 'isla ross': { id: 'j', name: 'Isla Ross', image: 'j.jpg', appearanceCount: 3 } },
    'pipers:index': {},
    'users:permissions/owner': { competitions: { hall: true, venue: false } },
    'users:permissions/sys': { admin: true },
    'competitions:data/hall/dancers': {
      d1: { firstName: 'Isla', lastName: 'Hidden', number: '7' },
      d2: { firstName: 'Isla', lastName: 'MacDonald' },
    },
    'competitions:data/hall/staff': { s1: { type: 'Judge', firstName: 'Isla', lastName: 'Unseen' }, s2: { type: 'Piper', firstName: 'Isla', lastName: 'Pipes' } },
  }
})
afterEach(() => vi.useRealTimers())

describe('searchAll from memory', () => {
  it('finds nothing, and reads nothing, for a q with no word in it', async () => {
    const search = getOnMemorySearch(db)
    for (const q of ['*', ' * ', '-isla', '.', '', '   ', 42, undefined]) {
      expect(Object.values(await search({ q } as Json, {})), String(q)).toEqual([null, null, null, null, null, null])
    }
    expect(reads).toEqual([])
  })

  it('answers with only the fields the app reads, and no dancer’s photo', async () => {
    const out = await getOnMemorySearch(db)({ q: 'isla macdonald' }, {})
    expect(JSON.parse(JSON.stringify(out.dancers))).toEqual({
      found: 1,
      grouped_hits: [{ group_key: ['Isla MacDonald'], hits: [{ document: { $name: 'Isla MacDonald', location: 'Calgary, AB' } }] }],
    })
    const { competitions } = await getOnMemorySearch(db)({ q: 'arena' }, {})
    expect(ids(competitions)).toEqual(['later'])
    expect(JSON.stringify(competitions)).not.toMatch(/example\.test/)
  })

  it('shows each person only what they may see', async () => {
    const search = getOnMemorySearch(db)
    const anyone = await search({ q: 'isla' }, {})
    expect(names(anyone.dancers)).toEqual(['Isla MacDonald', 'Isla MacDonell'])
    expect(names(anyone.judges)).toEqual(['Isla Ross'])
    expect(ids((await search({ q: 'hidden' }, signedIn('someone'))).competitions)).toEqual([])
    expect(names((await search({ q: 'secret' }, {})).places.venues)).toEqual([])

    for (const who of ['owner', 'sys']) {
      const mine = await search({ q: 'isla' }, signedIn(who))
      // Isla MacDonald is found once, by her profile.
      expect(names(mine.dancers), who).toEqual(['Isla MacDonald', 'Isla MacDonell', 'Isla Hidden'])
      expect(names(mine.judges), who).toEqual(['Isla Ross', 'Isla Unseen'])
      expect(names(mine.pipers), who).toEqual(['Isla Pipes'])
      expect(ids((await search({ q: 'hidden' }, signedIn(who))).competitions), who).toEqual(['hall'])
    }
    // `false` grants nothing.
    expect(ids((await search({ q: 'winter' }, signedIn('owner'))).competitions)).toEqual([])
  })

  it('puts competitions coming up before past ones, and a match on the name before the venue', async () => {
    const { competitions } = await getOnMemorySearch(db)({ q: 'fraser' }, signedIn('sys'))
    expect(ids(competitions)).toEqual(['soon', 'later', 'last', 'past', 'venue'])
    // Whether it's the venue or the town that matches makes no difference.
    set('competitions', { ...data.competitions, old: { name: 'Old', venue: 'Calgary Hall', date: '2019-01-01', listed: true } })
    set('competitions:listed', { ...data['competitions:listed'], old: true })
    expect(ids((await getOnMemorySearch(db)({ q: 'calgary' }, {})).competitions)).toEqual(['soon', 'later', 'last', 'past', 'old'])
  })

  it('groups places, and counts each organisation’s listed competitions', async () => {
    const out = await getOnMemorySearch(db)({ q: 'town hall' }, {})
    expect(names(out.places.venues)).toEqual(['Town Hall'])
    expect(out.places.venues.grouped_hits[0].hits).toHaveLength(3)
    expect(out.organisations.facet_counts[0].counts).toEqual([{ value: 'o1', count: 2 }])
  })

  it('keeps up with the database without reading it all again', async () => {
    const search = getOnMemorySearch(db)
    await search({ q: 'isla' }, {})
    set('dancers:index', { ...data['dancers:index'], 'isla new': { id: 'n', name: 'Isla New', appearanceCount: 1 } })
    expect(names((await search({ q: 'isla new' }, {})).dancers)).toEqual(['Isla New'])
    // One small check, not one a search, and not of anything kept live: the
    // SDK answers that from memory, whether or not the connection's alive.
    expect(reads).toEqual(['search:check'])
    expect(Object.keys(watchers).some((path) => 'search:check'.startsWith(path))).toBe(false)
    vi.advanceTimersByTime(61_000)
    await search({ q: 'isla' }, {})
    expect(reads).toHaveLength(2)
  })

  it('reconnects when the connection has died', async () => {
    const search = getOnMemorySearch(db)
    await search({ q: 'isla' }, {})
    vi.advanceTimersByTime(61_000)
    answering = false
    const out = search({ q: 'isla' }, {})
    await vi.advanceTimersByTimeAsync(3_000)
    expect(names((await out).dancers)).toHaveLength(2)
    expect(offline).toBe(1)
  })

  it('leaves words off only when nothing of any kind matches them all', async () => {
    const search = getOnMemorySearch(db)
    // A dancer's whole name: not the games that share its first word.
    set('dancers:index', { ...data['dancers:index'], 'fraser ross': { id: 'f', name: 'Fraser Ross', appearanceCount: 1 } })
    const dancer = await search({ q: 'fraser ross' }, {})
    expect(names(dancer.dancers)).toEqual(['Fraser Ross'])
    expect(ids(dancer.competitions)).toEqual([])
    // Nothing is called this, so what's nearest.
    expect(ids((await search({ q: 'fraser 2027' }, {})).competitions)).toEqual(['soon', 'later', 'last', 'past'])
  })

  it('looks only for the types asked for, each once', async () => {
    const out = await getOnMemorySearch(db)({ q: 'isla', types: Array(500).fill('judges') as Json }, {})
    expect(names(out.judges)).toEqual(['Isla Ross'])
    expect(out.dancers).toBeNull()
  })

  it('says so, and nothing more, when it can’t read the database', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = { child: () => ({ get: async () => { throw new Error('secret detail') }, on: () => {} }) }
    const error = await getOnMemorySearch(broken)({ q: 'isla' }, {}).catch((e: Json) => e)
    expect(error).toMatchObject({ code: 'unavailable' })
    expect(error.message).not.toMatch(/secret/)
    logged.mockRestore()
  })
})

describe('finding words', () => {
  const list = ['Isla MacDonald', 'Isla MacDonell', 'Niamh O’Brien', 'Eve Smith-Jones', 'Mary Ann Lee', 'Ann Lee', 'Geneviève Roy'].map((n) => searchable(n, [n]))
  const find = (q: string) => searchWords(list, q, () => 0, true).map((m) => m.item)

  it('forgives a typo, also in a word still being typed', () => {
    expect(find('isla mcdonald')).toEqual(['Isla MacDonald'])
    expect(find('isal macdonald')[0]).toBe('Isla MacDonald')
    expect(find('genveieve')).toEqual(['Geneviève Roy'])
    expect(find('macdnal')[0]).toBe('Isla MacDonald')
  })

  it('forgives a typo in a short word only if there are others to go by', () => {
    expect(find('evw smith')).toEqual(['Eve Smith-Jones'])
    expect(find('evw')).toEqual([])
  })

  it('only looks for typos when nothing matches as typed', () => {
    expect(find('isla macdonald')).toEqual(['Isla MacDonald'])
  })

  it('reads apostrophes, hyphens, and accents either way', () => {
    for (const q of ['obrien', 'o brien', "o'brien", 'O’Brien', 'brien']) expect(find(q), q).toEqual(['Niamh O’Brien'])
    for (const q of ['smith-jones', 'smithjones', 'jones', 'smith jones']) expect(find(q), q).toEqual(['Eve Smith-Jones'])
    expect(find('genevieve')).toEqual(['Geneviève Roy'])
  })

  it('puts the whole name first, and leaves words off the end only as a last resort', () => {
    expect(find('ann lee')).toEqual(['Ann Lee', 'Mary Ann Lee'])
    expect(find('niamh zzzz')).toEqual(['Niamh O’Brien'])
    // Not everyone with that surname, nor a typo away from the first name.
    expect(find('zzzz lee')).toEqual([])
    expect(find('niahm zzzz')).toEqual([])
    expect(find('zzzz')).toEqual([])
  })

  it('counts typos from the start of a word', () => {
    expect(typosFromStart('macd', 'macdonald', 1)).toBe(0)
    expect(typosFromStart('mcad', 'macdonald', 1)).toBe(1)
    expect(typosFromStart('ross', 'macdonald', 2)).toBe(3)
  })
})
