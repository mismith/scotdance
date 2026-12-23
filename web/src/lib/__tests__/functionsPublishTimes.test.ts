// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { getOnCompetitionUpdated } from '../../../../functions/src/links'
import { clearPublishTime, publishAt, runPublishTimes } from '../../../../functions/src/publishTimes'
import { FakeRtdb, snap, type TriggerEvent } from './fakeRtdb'

// Competitions that publish themselves (functions/src/publishTimes.ts, ADR
// 0024): when they do, when they mustn't, and who's emailed. In the emulator
// each email goes to publishTimes:log, which is what these read.

/** Database values: untyped JSON. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

const COMPETITION = 'competitions/{competitionId}'
const CALGARY = { lat: 51.0447, lng: -114.0719 }
const MIN = 60_000
const HOUR = 60 * MIN
/** Friday 8 PM in Calgary, the night before. */
const NIGHT = Date.parse('2027-07-17T02:00:00Z')

const comp = (extra: Json = {}) => ({ name: 'Lochside Games', date: '2027-07-17', listed: true, publishTime: 'night', ...CALGARY, ...extra })
const dancers = { d1: { firstName: 'Ailsa', lastName: 'Grant', number: '101' } }

function setup(extra: Json = {}, data: Json = {}) {
  const rtdb = new FakeRtdb()
  rtdb.data = {
    competitions: { c1: comp(extra) },
    'competitions:data': { c1: { dancers } },
    'competitions:permissions': { c1: { users: { u1: true, u2: true, gone: true, no: false } } },
    ...data,
  }
  rtdb.patterns = [COMPETITION]
  const db = rtdb.ref() as never
  let failing: string | null = null
  const auth = {
    getUser: async (uid: string) => {
      if (uid === 'gone') throw Object.assign(new Error('no user'), { code: 'auth/user-not-found' })
      if (uid === failing) throw new Error('try later')
      return { email: `${uid}@example.test` }
    },
  }
  const run = (now: number) => runPublishTimes({ db, name: 'ScotDance.app' }, auth, true, now)
  const emails = (): Json[] => Object.values(rtdb.read('publishTimes:log') ?? {})
  return {
    rtdb,
    db,
    run,
    emails,
    c: (id = 'c1'): Json => rtdb.read(`competitions/${id}`),
    fail: (uid: string | null) => (failing = uid),
    set: (path: string, value: Json) => rtdb.write({ [path]: value }),
  }
}

describe('when it publishes', () => {
  it('waits for the time, then publishes once and says so to each admin', async () => {
    const t = setup()
    await t.run(NIGHT - MIN)
    expect(t.c().published).toBeUndefined()
    await t.run(NIGHT)
    expect(t.c()).toMatchObject({ published: true, listed: true })
    expect(t.c().publishTime).toBeUndefined()
    expect(t.emails().map((e) => e.to).sort()).toEqual(['u1@example.test', 'u2@example.test'])
    expect(t.emails()[0].model).toMatchObject({ heading: 'Lochside Games is published', published: true })
    expect(t.emails()[0].model.body).toContain('Friday, July 16 at 8 PM')
    await t.run(NIGHT + 5 * MIN)
    expect(t.emails()).toHaveLength(2)
    expect(t.rtdb.read('publishTimes:sending')).toBeNull()
    expect(t.rtdb.read('publishTimes:running')).toBeNull()
  })

  it('publishes nothing without a time, or once it’s taken off', async () => {
    const t = setup({ publishTime: null })
    await t.run(NIGHT)
    expect(t.c().published).toBeUndefined()
    const off = setup()
    off.set('competitions/c1/publishTime', null)
    await off.run(NIGHT)
    expect(off.c().published).toBeUndefined()
    expect(off.emails()).toEqual([])
  })

  it('follows the date when it moves', async () => {
    const t = setup()
    t.set('competitions/c1/date', '2027-07-24')
    await t.run(NIGHT)
    expect(t.c().published).toBeUndefined()
    await t.run(NIGHT + 7 * 24 * HOUR)
    expect(t.c().published).toBe(true)
  })

  it('does nothing about a time long gone: a mistyped year never publishes it', async () => {
    const t = setup({ date: '2026-07-17' })
    await t.run(NIGHT)
    expect(t.c().published).toBeUndefined()
    const late = setup()
    await late.run(NIGHT + 3 * HOUR)
    expect(late.c().published).toBeUndefined()
    // A run or two missed is fine.
    const soon = setup()
    await soon.run(NIGHT + 2 * HOUR)
    expect(soon.c().published).toBe(true)
  })

  it('goes by its own time zone, else the organiser’s', () => {
    expect(publishAt(comp())?.at).toBe(NIGHT)
    expect(publishAt(comp({ lat: null, lng: null, publishZone: 'Europe/London' }))?.at).toBe(Date.parse('2027-07-16T19:00:00Z'))
    expect(publishAt(comp({ lat: null, lng: null, publishZone: 'Not/AZone' }))?.at).toBe(Date.parse('2027-07-17T00:00:00Z'))
  })
})

describe('what it leaves alone', () => {
  it('stays unpublished when it’s unpublished afterwards', async () => {
    const t = setup()
    await t.run(NIGHT)
    t.set('competitions/c1/published', false)
    await t.run(NIGHT + 5 * MIN)
    expect(t.c().published).toBe(false)
  })

  it('stays unpublished when it’s published early by hand (the old app’s way), then unpublished', async () => {
    const t = setup()
    t.set('competitions/c1/published', true)
    await clearPublishTime(t.db, 'c1')
    t.set('competitions/c1/published', false)
    await t.run(NIGHT)
    expect(t.c().published).toBe(false)
    expect(t.emails()).toEqual([])
  })

  it('doesn’t list one that’s been unlisted, or touch one that’s published', async () => {
    const t = setup({ listed: false })
    await t.run(NIGHT)
    expect(t.c()).toMatchObject({ listed: false })
    expect(t.c().published).toBeUndefined()
    const up = setup({ published: true })
    await up.run(NIGHT)
    expect(up.emails()).toEqual([])
  })

  it('stops if it’s changed as it goes to publish', async () => {
    for (const change of [{ publishTime: null }, { publishTime: 'morning' }, { listed: false }, { date: '2027-08-01' }]) {
      const t = setup()
      t.rtdb.duringTransaction = (path) => {
        if (path !== 'competitions/c1') return
        t.rtdb.duringTransaction = null
        t.rtdb.write(Object.fromEntries(Object.entries(change).map(([k, v]) => [`competitions/c1/${k}`, v])))
      }
      await t.run(NIGHT)
      expect(t.c().published).toBeUndefined()
      expect(t.emails()).toEqual([])
      expect(t.rtdb.read('publishTimes:sending')).toBeNull()
    }
  })
})

describe('retries', () => {
  it('emails only who’s left when one fails', async () => {
    const t = setup()
    t.fail('u2')
    await t.run(NIGHT)
    expect(t.emails().map((e) => e.to)).toEqual(['u1@example.test'])
    t.fail(null)
    await t.run(NIGHT + 5 * MIN)
    expect(t.emails().map((e) => e.to)).toEqual(['u1@example.test', 'u2@example.test'])
    expect(t.rtdb.read('publishTimes:sending')).toBeNull()
  })

  it('finishes one that stopped just after publishing, and redoes one that stopped just before', async () => {
    const at = { at: NIGHT, when: 'Friday, July 16 at 8 PM' }
    const after = setup({ publishTime: null, published: true }, { 'publishTimes:sending': { c1: at } })
    await after.run(NIGHT + 5 * MIN)
    expect(after.emails()).toHaveLength(2)
    const before = setup({}, { 'publishTimes:sending': { c1: at } })
    await before.run(NIGHT + 5 * MIN)
    expect(before.c().published).toBe(true)
    expect(before.emails()).toHaveLength(2)
  })

  it('runs one at a time', async () => {
    const t = setup()
    await Promise.all([t.run(NIGHT), t.run(NIGHT)])
    expect(t.emails()).toHaveLength(2)
    const held = setup({}, { 'publishTimes:running': NIGHT - MIN })
    await held.run(NIGHT)
    expect(held.c().published).toBeUndefined()
    // One that crashed doesn't hold it for good.
    await held.run(NIGHT + 15 * MIN)
    expect(held.c().published).toBe(true)
  })
})

describe('with no dancers', () => {
  const none = { 'competitions:data': { c1: { dancers: null } } }

  it('reminds its admins the day before, once', async () => {
    const t = setup({}, none)
    await t.run(NIGHT - 25 * HOUR)
    expect(t.emails()).toEqual([])
    await t.run(NIGHT - 24 * HOUR)
    await t.run(NIGHT - 24 * HOUR + 5 * MIN)
    expect(t.emails()).toHaveLength(2)
    expect(t.emails()[0].model.heading).toBe('Lochside Games has no dancers yet')
    // Moved a week on: that one gets its own.
    t.set('competitions/c1/date', '2027-07-24')
    await t.run(NIGHT + 6 * 24 * HOUR)
    expect(t.emails()).toHaveLength(4)
  })

  it('says nothing the day before when there are some, or when the time’s only just been picked', async () => {
    const t = setup()
    await t.run(NIGHT - 24 * HOUR)
    expect(t.emails()).toEqual([])
    const soon = setup({}, none)
    await soon.run(NIGHT - 5 * HOUR)
    expect(soon.emails()).toEqual([])
  })

  it('stays unpublished at the time, says so once, and lets the time go', async () => {
    const t = setup({}, none)
    await t.run(NIGHT)
    await t.run(NIGHT + 5 * MIN)
    expect(t.c().published).toBeUndefined()
    expect(t.c().publishTime).toBeUndefined()
    expect(t.emails()).toHaveLength(2)
    expect(t.emails()[0].model).toMatchObject({ heading: 'Lochside Games wasn’t published', published: false })
  })
})

describe('linked competitions', () => {
  const linked = (extra: Json = {}) => ({
    competitions: { c1: comp(), c2: comp({ name: 'Sunday Games', date: '2027-07-18', publishTime: extra.c2Time ?? null }), c3: comp({ name: 'Own Way Games', publishTime: null }) },
    'competitions:data': { c1: { dancers: extra.none ? null : dancers }, c2: { dancers } },
    'competitions:permissions': { c1: { users: { u1: true } }, c2: { users: { u1: true, u2: true } }, c3: { users: { u3: true } } },
    competitionLinks: { l1: { primary: 'c1', competitions: { c1: true, c2: true, c3: true } } },
    'competitionLinks:of': { c1: 'l1', c2: 'l1', c3: 'l1' },
    'competitionLinks:sync': { c2: { visibility: true } },
  })
  async function settle(t: ReturnType<typeof setup>) {
    const onUpdated = getOnCompetitionUpdated(t.db)
    for (const e of t.rtdb.events.splice(0) as TriggerEvent[]) await onUpdated({ before: snap(e.before), after: snap(e.after) }, { params: e.params })
  }

  it('takes along the ones that share it, and only those, with one email each', async () => {
    const t = setup({}, linked())
    await t.run(NIGHT)
    await settle(t)
    expect(t.c('c1').published).toBe(true)
    expect(t.c('c2').published).toBe(true)
    expect(t.c('c3').published).toBeUndefined()
    expect(t.emails().map((e) => e.to).sort()).toEqual(['u1@example.test', 'u2@example.test'])
    expect(t.emails()[0].model.heading).toBe('Lochside Games and 1 linked competition are published')
  })

  it('goes ahead when any of them has dancers', async () => {
    const t = setup({}, linked({ none: true }))
    await t.run(NIGHT)
    expect(t.c('c1').published).toBe(true)
  })

  it('ignores a time left on one that shares it from the main one', async () => {
    const t = setup({}, linked({ c2Time: '2027-07-10T12:00' }))
    await t.run(Date.parse('2027-07-10T18:00:00Z'))
    expect(t.c('c2').published).toBeUndefined()
    expect(t.emails()).toEqual([])
  })
})
