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
  return {
    ...(await import('../store')),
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
    for (const path of ['competitions/sandras-demo', 'competitions/sandras-demo/name', 'competitions:data/sandras-demo/dancers/a', 'competitions:changed/sandras-demo'])
      expect(isDemoPath(path), path).toBe(true)
    for (const path of ['competitions/demo', 'competitions/sandras-demo2', 'competitions/real/sandras-demo', 'competitions', 'users/sandras-demo', 'dancers/sandras-demo'])
      expect(isDemoPath(path), path).toBe(false)
  })

  it('is read, watched and changed without asking the server', async () => {
    const { getSaved, getStamp, onValueSaved, write, saveState, canEdit, demoOpen } = await fresh()
    expect(canEdit.value).toBe(false)
    demoOpen.value = true
    expect(canEdit.value).toBe(true)

    const seen: unknown[] = []
    const stop = onValueSaved(query('competitions/sandras-demo/name'), (s) => seen.push(s.val()))
    await write({ 'competitions/sandras-demo/name': 'Mine', 'competitions/sandras-demo/listed': true, 'competitions/sandras-demo/published': true })
    expect((await getSaved(query('competitions/sandras-demo'))).val()).toMatchObject({ name: 'Mine', listed: true, published: true })
    expect(await getStamp(query('competitions:changed/sandras-demo'))).toBeNull()
    expect(seen).toEqual(['Sandra’s Demo Championship', 'Mine'])
    stop()
    await write({ 'competitions/sandras-demo/name': 'Again' })
    expect(seen).toHaveLength(2)

    expect(saveState.lastSavedAt).not.toBeNull()
    expect(server.calls).toEqual([])
  })

  it('refuses a change that’s part demo, part real', async () => {
    const { write, readDemo } = await fresh()
    await expect(write({ 'competitions/sandras-demo/name': 'Mine', 'competitions/real/name': 'Theirs' })).rejects.toThrow()
    expect(readDemo('competitions/sandras-demo/name')).toBe('Sandra’s Demo Championship')
    expect(server.calls).toEqual([])
  })

  it('leaves real competitions to the server', async () => {
    const { getSaved } = await fresh()
    void getSaved(query('competitions/real'))
    expect(server.calls).toEqual(['get competitions/real'])
  })

  it('keeps values as the database does', async () => {
    const { writeDemo, readDemo } = await fresh()
    writeDemo({ 'competitions:data/sandras-demo/x/a': { b: null, c: {}, d: [] }, 'competitions:data/sandras-demo/x/off': false, 'competitions:data/sandras-demo/x/list': ['a', 'b', 'c'] })
    expect(readDemo('competitions:data/sandras-demo/x')).toEqual({ off: false, list: ['a', 'b', 'c'] })
    writeDemo({ 'competitions:data/sandras-demo/x/list/1': null })
    expect(readDemo('competitions:data/sandras-demo/x/list')).toEqual(['a', null, 'c'])
    writeDemo({ 'competitions:data/sandras-demo/x/list': null, 'competitions:data/sandras-demo/x/off': null })
    expect(readDemo('competitions:data/sandras-demo/x')).toBeNull()
  })

  it('hands out copies, so nothing can change it by accident', async () => {
    const { readDemo } = await fresh()
    ;(readDemo('competitions/sandras-demo') as { name: string }).name = 'Oops'
    expect(readDemo('competitions/sandras-demo/name')).toBe('Sandra’s Demo Championship')
  })

  it('is still there after a reload, until it’s started again', async () => {
    ;(await fresh()).writeDemo({ 'competitions/sandras-demo/name': 'Mine' })
    const again = await fresh()
    expect(again.readDemo('competitions/sandras-demo/name')).toBe('Mine')
    again.restartDemo()
    expect(again.readDemo('competitions/sandras-demo/name')).toBe('Sandra’s Demo Championship')
    expect((await fresh()).readDemo('competitions/sandras-demo/name')).toBe('Sandra’s Demo Championship')
  })

  it('starts afresh the next day, dancing that day', async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 22, 10), toFake: ['Date'] })
    ;(await fresh()).writeDemo({ 'competitions/sandras-demo/name': 'Mine' })
    vi.setSystemTime(new Date(2026, 11, 23, 10))
    const { readDemo } = await fresh()
    expect(readDemo('competitions/sandras-demo')).toMatchObject({ name: 'Sandra’s Demo Championship', date: '2026-12-23', listed: false, published: false })
    expect(readDemo('competitions:data/sandras-demo/schedule/days/day-1/name')).toBe('Wednesday')
    vi.useRealTimers()
  })

  it('takes up what another tab changed', async () => {
    const { watchDemo, readDemo } = await fresh()
    const seen: unknown[] = []
    watchDemo('competitions/sandras-demo/name', (v) => seen.push(v))
    const theirs = await fresh()
    theirs.writeDemo({ 'competitions/sandras-demo/name': 'From the other tab' })
    window.dispatchEvent(new StorageEvent('storage', { key: 'demo-competition' }))
    expect(readDemo('competitions/sandras-demo/name')).toBe('From the other tab')
    expect(seen).toEqual(['Sandra’s Demo Championship', 'From the other tab'])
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
