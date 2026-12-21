import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

// Favourites, and the old app's per-competition dancer favourites: those are
// copied to the person they belong to, once, and never deleted (the old app
// still reads them).

// Paths only: the Firebase calls below are all stubbed.
const NS = import.meta.env.VITE_FIREBASE_DATA_NAMESPACE || 'production'
const writes: Array<{ path: string; value: unknown }> = []
const index: Record<string, string> = {}
/** Names two people share, and each profile's entries. */
const shared: Record<string, Record<string, { id: string }>> = {}
const appearances: Record<string, Record<string, unknown>> = {}
/** Profiles that exist but aren't what their name looks up to (e.g. a duplicate). */
const extraPeople: string[] = []
let indexDown = false
const auth = reactive<{ uid: string | null }>({ uid: null })
/** Live listeners, by path: their favourites, and their dancers with alerts off. */
const listeners = new Map<string, (val: unknown) => void>()
const listening = () => [...listeners.keys()].find((p) => p.includes('users:favorites/')) ?? null
const emit = (val: unknown) => listeners.get(listening()!)!(val)
const emitAlertsOff = (val: unknown) => listeners.get([...listeners.keys()].find((p) => p.includes('users:alertsOff/'))!)!(val)

vi.mock('@/firebase', () => ({ database: {}, dataRef: () => ({}) }))
vi.mock('firebase/database', () => ({
  ref: (_db: unknown, path: string) => ({ path }),
  // People (profiles) exist under /dancers; old per-competition keys don't.
  get: async (r: { path: string }) => ({
    exists: () => [...Object.values(index), ...extraPeople].some((id) => r.path.endsWith(`/dancers/${id}/name`)),
    val: () => Object.entries(appearances).find(([id]) => r.path.endsWith(`/dancers/${id}/appearances`))?.[1] ?? null,
  }),
  set: async (r: { path: string }, value: unknown) => void writes.push({ path: r.path, value }),
  update: async (r: { path: string }, value: unknown) => void writes.push({ path: r.path, value }),
}))
vi.mock('@/lib/offline', () => ({
  onValueSaved: (r: { path: string }, cb: (snap: { val: () => unknown }) => void) => {
    listeners.set(r.path, (v) => cb({ val: () => v }))
    return () => listeners.delete(r.path)
  },
}))
vi.mock('@/lib/entityIndex', () => ({
  lookupEntityEntryOrThrow: async (_ns: string, name: string) => {
    if (indexDown) throw new Error('offline')
    const id = index[name.toLowerCase()]
    return id ? { id, people: shared[name.toLowerCase()] } : null
  },
  peopleIn: (e: { id: string; people?: Record<string, { id: string }> } | null) => (!e ? [] : e.people ? Object.values(e.people) : [e]),
}))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))

const { copyOldDancerFavourites, useFavoritesStore } = await import('@/stores/favorites')

const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  writes.length = 0
  for (const k of Object.keys(index)) delete index[k]
  index['isla ross'] = 'personIsla'
  index['ava grant'] = 'personAva'
  extraPeople.length = 0
  indexDown = false
  auth.uid = null
  setActivePinia(createPinia())
})

describe('copyOldDancerFavourites', () => {
  it('follows the person behind a named old favourite and notes it, deleting nothing', async () => {
    await copyOldDancerFavourites('u1', {
      dancers: { oldIsla: 'Isla Ross', oldTrue: true, personAva: 'Ava Grant' },
    })
    expect(writes).toEqual([
      {
        path: `${NS}/users:favorites/u1`,
        value: { 'dancers/personIsla': 'Isla Ross', 'oldDancers/oldIsla': 'personIsla' },
      },
    ])
    expect(Object.values(writes[0].value as object)).not.toContain(null)
  })

  it('leaves a follow of a profile alone, even when its name now finds another profile', async () => {
    // Followed in v4 under a profile that's since lost its name to a duplicate.
    extraPeople.push('personIslaOld')
    await copyOldDancerFavourites('u1', { dancers: { personIslaOld: 'Isla Ross' } })
    expect(writes).toEqual([])
  })

  it('does nothing the second time', async () => {
    await copyOldDancerFavourites('u1', {
      dancers: { oldIsla: 'Isla Ross', personIsla: 'Isla Ross' },
      oldDancers: { oldIsla: 'personIsla' },
    })
    expect(writes).toEqual([])
  })

  it('does not follow again someone you unfollowed', async () => {
    // Copied before, then unfollowed in v4: the person's key is gone.
    await copyOldDancerFavourites('u1', { dancers: { oldIsla: 'Isla Ross' }, oldDancers: { oldIsla: 'personIsla' } })
    expect(writes).toEqual([])
  })

  it('keeps an existing follow as it is, and folds two old entries into one person', async () => {
    await copyOldDancerFavourites('u1', {
      dancers: { personIsla: 'Isla R.', old2018: 'Isla Ross', old2019: 'Isla Ross' },
    })
    expect(writes[0].value).toEqual({ 'oldDancers/old2018': 'personIsla', 'oldDancers/old2019': 'personIsla' })
  })

  it('drops a name no one goes by now, deleting nothing', async () => {
    // Followed three times in the old app under a name since corrected.
    await copyOldDancerFavourites('u1', {
      dancers: { oldGone1: 'Isla Ross AB', oldGone2: 'Isla Ross AB', oldIsla: 'Isla Ross' },
    })
    expect(writes[0].value).toEqual({
      'dancers/personIsla': 'Isla Ross',
      'oldDancers/oldGone1': true,
      'oldDancers/oldGone2': true,
      'oldDancers/oldIsla': 'personIsla',
    })
  })

  it('follows the right one of two dancers who share a name', async () => {
    shared['isla ross'] = { personIsla: { id: 'personIsla' }, personIsla2: { id: 'personIsla2' } }
    appearances.personIsla2 = { 'c1:oldIsla': true }
    await copyOldDancerFavourites('u1', { dancers: { oldIsla: 'Isla Ross', oldOther: 'Isla Ross' } })
    delete shared['isla ross']
    expect(writes[0].value).toEqual({
      'dancers/personIsla2': 'Isla Ross',
      'oldDancers/oldIsla': 'personIsla2',
      'dancers/personIsla': 'Isla Ross',
      'oldDancers/oldOther': 'personIsla',
    })
  })

  it('leaves names alone while it can’t look them up', async () => {
    indexDown = true
    await copyOldDancerFavourites('u1', { dancers: { oldIsla: 'Isla Ross' } })
    expect(writes).toEqual([])
  })
})

describe('useFavoritesStore', () => {
  it('lists the people you follow, not the old per-competition keys', async () => {
    const fav = useFavoritesStore()
    auth.uid = 'u1'
    await nextTick()
    expect(listening()).toBe(`${NS}/users:favorites/u1`)
    emit({
      dancers: { oldIsla: 'Isla Ross', oldGone: 'Isla Ross AB', oldTrue: true, personIsla: 'Isla Ross', personAva: 'Ava Grant' },
      oldDancers: { oldIsla: 'personIsla', oldGone: true },
      competitions: { c1: true },
    })
    expect(Object.keys(fav.dancers)).toEqual(['personIsla', 'personAva'])
    expect(fav.isFavorite('dancers', 'oldTrue')).toBe(false)
    expect(fav.isFavorite('dancers', 'personAva')).toBe(true)
    expect(fav.isFavorite('competitions', 'c1')).toBe(true)
  })

  it('copies old favourites once per session, from the first answer', async () => {
    useFavoritesStore()
    auth.uid = 'u1'
    await nextTick()
    emit({ dancers: { oldAva: 'Ava Grant' } })
    await flush()
    expect(writes).toHaveLength(1)
    emit({ dancers: { oldAva: 'Ava Grant', personAva: 'Ava Grant' }, oldDancers: { oldAva: 'personAva' } })
    await flush()
    expect(writes).toHaveLength(1)
  })

  it('forgets the last account the moment it changes', async () => {
    const fav = useFavoritesStore()
    auth.uid = 'u1'
    await nextTick()
    emit({ dancers: { personIsla: 'Isla Ross' }, competitions: { c1: true } })
    expect(Object.keys(fav.dancers)).toEqual(['personIsla'])

    auth.uid = 'u2'
    await nextTick()
    // u2's favourites haven't arrived yet: nothing of u1's shows meanwhile.
    expect(fav.dancers).toEqual({})
    expect(fav.competitions).toEqual({})
    expect(listening()).toBe(`${NS}/users:favorites/u2`)

    auth.uid = null
    await nextTick()
    expect(listening()).toBeNull()
    expect(fav.dancers).toEqual({})
  })

  it('writes a favourite under the person, with their name, alerts on; taking one off leaves nothing behind', async () => {
    const fav = useFavoritesStore()
    await expect(fav.setFavorite('dancers', 'personIsla', true, 'Isla Ross')).rejects.toThrow('Not signed in')
    auth.uid = 'u1'
    await nextTick()
    await fav.setFavorite('dancers', 'personIsla', true, 'Isla Ross')
    await fav.setFavorite('dancers', 'personAva', false)
    await fav.setFavorite('judges', 'judgeLisa', true, 'Lisa Barker')
    expect(writes).toEqual([
      { path: NS, value: { 'users:favorites/u1/dancers/personIsla': 'Isla Ross', 'users:alertsOff/u1/dancers/personIsla': null } },
      { path: NS, value: { 'users:favorites/u1/dancers/personAva': null, 'users:alertsOff/u1/dancers/personAva': null } },
      { path: `${NS}/users:favorites/u1/judges/judgeLisa`, value: 'Lisa Barker' },
    ])
  })

  // ADR 0008: a favourite dancer's alerts are on until turned off; a
  // competition's entry is its alerts.
  it('turns a favourite dancer’s alerts off and on, and keeps them a favourite', async () => {
    const fav = useFavoritesStore()
    auth.uid = 'u1'
    await nextTick()
    emit({ dancers: { personIsla: 'Isla Ross', personAva: 'Ava Grant' }, competitions: { c1: true } })
    emitAlertsOff({ personAva: true })
    expect(fav.hasAlerts('dancers', 'personIsla')).toBe(true)
    expect(fav.hasAlerts('dancers', 'personAva')).toBe(false)
    expect(fav.isFavorite('dancers', 'personAva')).toBe(true)
    expect(fav.hasAlerts('dancers', 'nobody')).toBe(false)
    expect(fav.hasAlerts('competitions', 'c1')).toBe(true)
    expect(fav.hasAlerts('competitions', 'c2')).toBe(false)

    await fav.setDancerAlerts('personIsla', false)
    await fav.setDancerAlerts('personAva', true)
    expect(writes).toEqual([
      { path: `${NS}/users:alertsOff/u1/dancers/personIsla`, value: true },
      { path: `${NS}/users:alertsOff/u1/dancers/personAva`, value: null },
    ])

    // Another account: none of it carries over.
    auth.uid = 'u2'
    await nextTick()
    expect(fav.dancerAlertsOff).toEqual({})
    expect([...listeners.keys()].sort()).toEqual([`${NS}/users:alertsOff/u2/dancers`, `${NS}/users:favorites/u2`])
  })
})
