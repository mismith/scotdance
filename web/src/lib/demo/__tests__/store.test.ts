import { beforeEach, describe, expect, it, vi } from 'vitest'

// The demo competition lives in this browser: nothing about it may reach the
// database, and it has to behave as the database would.

const server = vi.hoisted(() => ({ calls: [] as string[] }))
vi.mock('@/firebase', () => ({ database: {}, NAMESPACE: 'development', dataRef: (path: string) => query(path) }))
vi.mock('firebase/database', () => {
  const touch = (name: string) => (q: { path?: string }) => {
    if (q.path !== '.info/connected') server.calls.push(`${name} ${q.path}`)
    return name === 'onValue' ? () => {} : new Promise(() => {})
  }
  return {
    ref: (_db: unknown, path = '') => ({ path }),
    child: (r: { path: string }, k: string) => ({ path: `${r.path}/${k}` }),
    push: () => ({ key: 'new' }),
    get: touch('get'),
    onValue: touch('onValue'),
    update: touch('update'),
    set: touch('set'),
  }
})
const query = (path: string) => ({ path, toString: () => `https://db.test/development/${path}` }) as never

const fresh = async () => {
  vi.resetModules()
  const store = await import('../store')
  await store.loadDemo()
  return {
    ...store,
    ...(await import('@/lib/offline')),
    ...(await import('@/lib/admin/write')),
  }
}

beforeEach(() => {
  localStorage.clear()
  server.calls = []
})

describe('the demo competition', () => {
  it('knows its own paths from everything else', async () => {
    const { isDemoPath } = await fresh()
    for (const path of ['competitions/demo-championship', 'competitions/demo-championship/name', 'competitions:data/demo-championship/dancers/a', 'competitions:changed/demo-championship'])
      expect(isDemoPath(path), path).toBe(true)
    for (const path of ['competitions/demo', 'competitions/demo-championship2', 'competitions/real/demo-championship', 'competitions', 'users/demo-championship', 'dancers/demo-championship'])
      expect(isDemoPath(path), path).toBe(false)
  })

  it('is read, watched and changed without asking the server', async () => {
    const { getSaved, getStamp, onValueSaved, write, saveState, canEdit, demoOpen } = await fresh()
    expect(canEdit.value).toBe(false)
    demoOpen.value = true
    expect(canEdit.value).toBe(true)

    const seen: unknown[] = []
    const stop = onValueSaved(query('competitions/demo-championship/name'), (s) => seen.push(s.val()))
    await write({ 'competitions/demo-championship/name': 'Mine', 'competitions/demo-championship/listed': true, 'competitions/demo-championship/published': true })
    expect((await getSaved(query('competitions/demo-championship'))).val()).toMatchObject({ name: 'Mine', listed: true, published: true })
    expect(await getStamp(query('competitions:changed/demo-championship'))).toBeNull()
    expect(seen).toEqual(['Demo Championship', 'Mine'])
    stop()
    await write({ 'competitions/demo-championship/name': 'Again' })
    expect(seen).toHaveLength(2)

    expect(saveState.lastSavedAt).not.toBeNull()
    expect(server.calls).toEqual([])
  })

  it('refuses a change that’s part demo, part real', async () => {
    const { write, readDemo } = await fresh()
    await expect(write({ 'competitions/demo-championship/name': 'Mine', 'competitions/real/name': 'Theirs' })).rejects.toThrow()
    expect(readDemo('competitions/demo-championship/name')).toBe('Demo Championship')
    expect(server.calls).toEqual([])
  })

  it('leaves real competitions to the server', async () => {
    const { getSaved } = await fresh()
    void getSaved(query('competitions/real'))
    expect(server.calls).toEqual(['get competitions/real'])
  })

  it('keeps values as the database does', async () => {
    const { writeDemo, readDemo } = await fresh()
    writeDemo({ 'competitions:data/demo-championship/x/a': { b: null, c: {}, d: [] }, 'competitions:data/demo-championship/x/off': false, 'competitions:data/demo-championship/x/list': ['a', 'b', 'c'] })
    expect(readDemo('competitions:data/demo-championship/x')).toEqual({ off: false, list: ['a', 'b', 'c'] })
    writeDemo({ 'competitions:data/demo-championship/x/list/1': null })
    expect(readDemo('competitions:data/demo-championship/x/list')).toEqual(['a', null, 'c'])
    writeDemo({ 'competitions:data/demo-championship/x/list': null, 'competitions:data/demo-championship/x/off': null })
    expect(readDemo('competitions:data/demo-championship/x')).toBeNull()
  })

  it('hands out copies, so nothing can change it by accident', async () => {
    const { readDemo } = await fresh()
    ;(readDemo('competitions/demo-championship') as { name: string }).name = 'Oops'
    expect(readDemo('competitions/demo-championship/name')).toBe('Demo Championship')
  })

  it('is still there after a reload, until it’s started again', async () => {
    ;(await fresh()).writeDemo({ 'competitions/demo-championship/name': 'Mine' })
    const again = await fresh()
    expect(again.readDemo('competitions/demo-championship/name')).toBe('Mine')
    again.restartDemo()
    expect(again.readDemo('competitions/demo-championship/name')).toBe('Demo Championship')
    expect((await fresh()).readDemo('competitions/demo-championship/name')).toBe('Demo Championship')
  })

  it('starts afresh the next day, dancing that day', async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 22, 10), toFake: ['Date'] })
    ;(await fresh()).writeDemo({ 'competitions/demo-championship/name': 'Mine' })
    vi.setSystemTime(new Date(2026, 11, 23, 10))
    const { readDemo } = await fresh()
    expect(readDemo('competitions/demo-championship')).toMatchObject({ name: 'Demo Championship', date: '2026-12-23', listed: false, published: false })
    expect(readDemo('competitions:data/demo-championship/schedule/days/day-1/name')).toBe('Wednesday')
    vi.useRealTimers()
  })

  it('takes up what another tab changed', async () => {
    const { watchDemo, readDemo } = await fresh()
    const seen: unknown[] = []
    watchDemo('competitions/demo-championship/name', (v) => seen.push(v))
    const theirs = await fresh()
    theirs.writeDemo({ 'competitions/demo-championship/name': 'From the other tab' })
    window.dispatchEvent(new StorageEvent('storage', { key: 'demo-competition' }))
    expect(readDemo('competitions/demo-championship/name')).toBe('From the other tab')
    expect(seen).toEqual(['Demo Championship', 'From the other tab'])
  })
})

describe('whose demo it is', () => {
  const NAME = 'competitions/demo-championship/name'

  it('is named after whoever’s signed in, and no one when signed out', async () => {
    const { nameDemoAfter, readDemo, restartDemo, watchDemo } = await fresh()
    const seen: unknown[] = []
    watchDemo(NAME, (v) => seen.push(v))
    nameDemoAfter('Sandra MacLeod')
    restartDemo()
    expect(readDemo(NAME)).toBe('Sandra’s Demo Championship')
    nameDemoAfter(null)
    expect(seen).toEqual(['Demo Championship', 'Sandra’s Demo Championship', 'Demo Championship'])
    expect(server.calls).toEqual([])
  })

  it('leaves a name they gave it alone', async () => {
    const { nameDemoAfter, readDemo, writeDemo } = await fresh()
    writeDemo({ [NAME]: 'Mine' })
    nameDemoAfter('Sandra')
    expect(readDemo(NAME)).toBe('Mine')
  })

  it('only uses what looks like a first name', async () => {
    const { firstNameOf } = await fresh()
    const names = { 'Sandra MacLeod': 'Sandra', ' murray ': 'Murray', 'Anne-Marie O’Neil': 'Anne-Marie', Zoë: 'Zoë' }
    for (const [from, first] of Object.entries(names)) expect(firstNameOf(from), from).toBe(first)
    for (const none of [null, undefined, '', '  ', 'J Smith', 'J. Smith', 'Mrs Smith', 'Mrs. Smith', 'The Dance Studio', 'someone@example.com', '1234'])
      expect(firstNameOf(none), String(none)).toBeNull()
  })
})

describe('where it’s held', () => {
  const held = async (timeZone: string, language = 'en-CA') => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions)
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(language)
    const { demoData } = await import('../data')
    const { location, country } = demoData('2026-12-22').competition
    vi.restoreAllMocks()
    return `${location}, ${country}`
  }

  it('is roughly near them, by time zone, then country', async () => {
    expect(await held('America/Edmonton')).toBe('Canmore, AB, CA')
    expect(await held('America/Toronto')).toBe('Guelph, ON, CA')
    expect(await held('Europe/London')).toBe('Stirling, GB')
    expect(await held('Australia/Melbourne')).toBe('Ballarat, VIC, AU')
    expect(await held('Australia/Perth')).toBe('Bunbury, WA, AU')
    expect(await held('Africa/Johannesburg')).toBe('Benoni, ZA')
    // American, whatever language the device is in.
    expect(await held('America/New_York', 'en-GB')).toBe('Asheville, NC, US')
    expect(await held('America/Phoenix', 'en-GB')).toBe('Fort Collins, CO, US')
    expect(await held('America/Anchorage', 'en-US')).toBe('Asheville, NC, US')
    expect(await held('Asia/Tokyo', 'ja-JP')).toBe('Canmore, AB, CA')
  })
})

describe('what the demo starts with', () => {
  it('hangs together: every id in it leads somewhere', async () => {
    const { demoData } = await import('../data')
    const { data } = demoData('2026-12-22')
    type Rec = Record<string, Record<string, unknown>>
    const { groups, dancers, dances, platforms, staff, results, draws } = data as unknown as Record<string, Rec>
    const numbers = new Set(Object.values(dancers).map((d) => d.number))
    expect(numbers.size).toBe(Object.keys(dancers).length)
    for (const d of Object.values(dancers)) if (d.groupId) expect(groups).toHaveProperty(String(d.groupId))
    for (const [groupId, byDance] of Object.entries(results)) {
      expect(groups).toHaveProperty(groupId)
      for (const [danceId, ids] of Object.entries(byDance)) {
        if (!['callbacks', 'overall'].includes(danceId)) expect(dances).toHaveProperty(danceId)
        for (const id of ids as string[]) expect(dancers[id]?.groupId).toBe(groupId)
      }
    }
    for (const byDance of Object.values(draws)) for (const list of Object.values(byDance)) for (const n of list as string[]) expect(numbers).toContain(n)
    const schedule = JSON.stringify(data.schedule)
    for (const [, id] of schedule.matchAll(/"(platform-\d)"/g)) expect(platforms).toHaveProperty(id)
    for (const [, id] of schedule.matchAll(/"(judge-\d)"/g)) expect(staff).toHaveProperty(id)
  })
})
