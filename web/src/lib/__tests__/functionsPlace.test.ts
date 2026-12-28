// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { getOnFindPlace, placeOf, placeWords } from '../../../../functions/src/place'
import type { GeocodeHit } from '../../../../functions/src/utility/geocode'
import { FakeRtdb } from './fakeRtdb'

// Where a typed venue's map pin comes from (functions/src/place.ts): a venue the app knows, else the words looked
// up. Shared by the assistants' tools, the Add a competition form's submission and Manage › Details (`findPlace`).

const HIT: GeocodeHit = { lat: 55.9, lng: -3.2, country: 'GB', region: 'Scotland', locality: 'Edinburgh', formatted: '1 Made Up Row, Edinburgh' }
const world = () => {
  const rtdb = new FakeRtdb()
  rtdb.write({
    'venues/v1': { name: 'Thistle Hall', locality: 'Leith', country: 'GB', lat: 55.97, lng: -3.17 },
    'venues:index/thistle hall|leith': { id: 'v1' },
    'users:permissions/organiser/competitions/c1': true,
    'users:permissions/boss/admin': true,
  })
  return rtdb
}
const reader = (rtdb: FakeRtdb) => async (path: string) => rtdb.read(path)
const finder = (hit: GeocodeHit | null, asked: string[] = []) => async (words: string) => { asked.push(words); return hit }

describe('placeOf', () => {
  it('needs more than a venue’s name', () => {
    expect(placeWords('Thistle Hall')).toBe('')
    expect(placeWords('Thistle Hall', '', 'Leith', 'United Kingdom')).toBe('Thistle Hall, Leith, United Kingdom')
  })

  it('a venue the app knows keeps its pin, and nothing is looked up', async () => {
    const asked: string[] = []
    const placed = await placeOf(reader(world()), finder(HIT, asked), { venue: 'Thistle Hall', town: 'Leith' })
    expect(placed).toEqual({ pin: { lat: 55.97, lng: -3.17, country: 'GB', locality: 'Leith' }, where: null, known: true })
    expect(asked).toEqual([])
    // An address just typed says where, even there
    expect((await placeOf(reader(world()), finder(HIT, asked), { venue: 'Thistle Hall', address: '1 Made Up Row', town: 'Leith', byAddress: true }))?.known).toBe(false)
    expect(asked).toEqual(['Thistle Hall, 1 Made Up Row, Leith'])
  })

  it('any other is looked up from its words; nothing found, a failure or another country is no pin', async () => {
    const asked: string[] = []
    const ask = { venue: 'Corn Exchange', address: '1 Made Up Row', town: 'Edinburgh' }
    expect(await placeOf(reader(world()), finder(HIT, asked), ask)).toEqual({
      pin: { lat: 55.9, lng: -3.2, country: 'GB', region: 'Scotland', locality: 'Edinburgh' }, where: '1 Made Up Row, Edinburgh', known: false,
    })
    expect(asked).toEqual(['Corn Exchange, 1 Made Up Row, Edinburgh'])
    expect(await placeOf(reader(world()), finder(null), ask)).toBeNull()
    expect(await placeOf(reader(world()), async () => { throw new Error('down') }, ask)).toBeNull()
    expect(await placeOf(reader(world()), undefined, ask)).toBeNull()
    expect(await placeOf(reader(world()), finder(HIT), { ...ask, country: { iso: 'CA', name: 'Canada' } })).toBeNull()
    expect(await placeOf(reader(world()), finder(HIT), { venue: 'Corn Exchange' })).toBeNull()
  })
})

describe('findPlace, for Manage › Details', () => {
  const call = (uid: string | null, data: object, hit: GeocodeHit | null = HIT, asked: string[] = []) =>
    getOnFindPlace(world().ref(), () => finder(hit, asked))(data, uid ? { auth: { uid } } : {})
  const typed = { competitionId: 'c1', venue: 'Corn Exchange', address: '1 Made Up Row', location: 'Edinburgh' }

  it('answers someone who manages the competition, or a system admin', async () => {
    expect((await call('organiser', typed))?.pin).toMatchObject({ lat: 55.9, lng: -3.2 })
    expect((await call('boss', typed))?.pin).toMatchObject({ lat: 55.9 })
    expect(await call('organiser', typed, null)).toBeNull()
  })

  it('looks nothing up for anyone else', async () => {
    const asked: string[] = []
    await expect(call(null, typed, HIT, asked)).rejects.toMatchObject({ code: 'unauthenticated' })
    await expect(call('stranger', typed, HIT, asked)).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(call('organiser', { ...typed, competitionId: 'c2' }, HIT, asked)).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(call('organiser', { ...typed, competitionId: 'a/b' }, HIT, asked)).rejects.toMatchObject({ code: 'invalid-argument' })
    expect(asked).toEqual([])
  })
})
