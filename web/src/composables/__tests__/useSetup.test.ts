import { effectScope, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { RawData } from '@/composables/admin/useManagedCompetition'
import { checkCompetition, resultsToFinish, setupToFinish } from '@shared/healthChecks'

// Manage's Overview (useSetup) and the check emails read one list of checks
// (shared/healthChecks.ts, ADR 0023): what the Overview makes of it, and that
// an email never says something the Overview doesn't.

const stored = vi.hoisted(() => ({ info: {} as unknown, data: {} as unknown }))
vi.mock('@/firebase', () => ({ database: {}, NAMESPACE: 'test', dataRef: (path: string) => path }))
vi.mock('firebase/database', async (original) => ({
  ...(await original<object>()),
  ref: (_: unknown, path: string) => path,
  onValue: (path: string, cb: (snap: { val: () => unknown }) => void) => {
    cb({ val: () => (path.startsWith('competitions:data/') ? stored.data : stored.info) })
    return () => {}
  },
}))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ uid: 'a1' }) }))
vi.mock('@/stores/me', () => ({ useMeStore: () => ({ hasCompetitionPerm: () => true }) }))
vi.mock('@/composables/useCompetitions', () => ({ forgetCompetitionsList: () => {} }))
vi.mock('@/lib/admin/write', () => ({ newKey: () => 'k', write: async () => {} }))
vi.mock('@/composables/admin/useSharedParts', () => ({
  useSharedParts: () => ({ shared: () => false, mainId: ref(null), mainName: ref(''), mainTo: () => null }),
}))

const { createManagedCompetition } = await import('@/composables/admin/useManagedCompetition')
const managed = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('@/composables/admin/useManagedCompetition', async (original) => ({
  ...(await original<object>()),
  useManagedCompetition: () => managed.current,
}))
const { useSetup } = await import('@/composables/admin/useSetup')

/** What the Overview says about a competition with this in it. */
function overview(data: RawData, info: { listed?: boolean } = { listed: true }) {
  stored.info = info
  stored.data = data
  return effectScope().run(() => {
    managed.current = createManagedCompetition(ref('c1'))
    const { status, problems, toFix } = useSetup()
    return { status: status.value, problems: problems.value.map((p) => ({ text: p.text, to: p.to })), toFix: toFix.value }
  })!
}

const on = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, true]))
const finished = (): RawData => ({
  staff: { s1: { type: 'Judge' } },
  categories: { k1: { name: 'Premier' }, k2: { name: 'Primary' } },
  groups: { g1: { name: '12 & Under 14', categoryId: 'k1', _order: 0 }, g2: { name: '4 & Under 7', categoryId: 'k2', _order: 1 } },
  dances: { d1: { name: 'Fling', groupIds: on('g1', 'g2'), _order: 0 }, d2: { name: 'Sword', groupIds: on('g1'), _order: 1 } },
  dancers: { e1: { groupId: 'g1', number: 2 }, e2: { groupId: 'g2', number: 1 } },
  results: { g1: { callbacks: ['e1'], d1: ['e1'], d2: false, overall: ['e1'] }, g2: { callbacks: false, d1: ['e2'] } },
})

describe('the Overview', () => {
  it('has nothing to fix once it’s all in', () => {
    const { status, problems } = overview(finished())
    expect(status.results).toEqual({ done: true, detail: '6 of 6 entered' })
    expect(status.staff.done).toBe(true)
    expect(problems).toEqual([])
  })

  it('counts everything there is to enter, with the trophy events someone can win', () => {
    const data = finished()
    delete (data.results as Record<string, Record<string, unknown>>).g1.overall
    data.trophyEvents = { t1: { name: 'Dancer of the Day', groupIds: on('g1') }, t2: { name: 'Fling', danceId: 'd1', groupIds: on('g1') }, t3: { name: 'Nobody yet' } }
    expect(overview(data).status.results).toEqual({ done: false, detail: '5 of 9 entered' })
  })

  it('links each thing to fix to the first of them', () => {
    const data = finished()
    data.groups!.g3 = { name: 'Extra', categoryId: 'gone', _order: 2 }
    data.dancers!.e3 = { groupId: 'gone', number: 9 }
    data.dancers!.e4 = { number: 3 }
    ;(data.results as Record<string, Record<string, unknown>>).g1.d1 = ['e1', '1700000000000']
    expect(overview(data).problems).toEqual([
      { text: '2 dancers need an age group', to: { name: 'manage.dancers', params: { competitionId: 'c1', itemId: 'e4' } } },
      { text: '1 age group needs a category', to: { name: 'manage.groups', params: { competitionId: 'c1', itemId: 'g3' } } },
      { text: '1 age group has no dances', to: { name: 'manage.groups', params: { competitionId: 'c1', itemId: 'g3' } } },
      { text: '1 result has a “?” for a missed number', to: { name: 'manage.results', params: { competitionId: 'c1', groupId: 'g1', danceId: 'd1' } } },
    ])
  })

  it('waits on no results once they’re hidden', () => {
    const { status, toFix } = overview({ ...finished(), results: false })
    expect(status.results).toEqual({ done: true, detail: 'Hidden' })
    expect(toFix).toBe(0)
  })
})

describe('the emails and the Overview agree', () => {
  const without = (change: (r: Record<string, Record<string, unknown>>) => void) => {
    const data = finished()
    change(data.results as Record<string, Record<string, unknown>>)
    return data
  }
  it.each([
    ['nothing in', { ...finished(), results: undefined }],
    ['a dance missing', without((r) => delete r.g1.d1)],
    ['an age group missing', without((r) => delete r.g2)],
    ['a stand-in', without((r) => (r.g1.d1 = ['1700000000000']))],
    ['no judges', { ...finished(), staff: undefined }],
  ])('%s: what an email mentions isn’t done on the Overview', (_, data) => {
    const checks = checkCompetition({ listed: true }, data)
    const { status } = overview(data)
    const emailed = { results: resultsToFinish(checks, data).length > 0, staff: setupToFinish(checks).judges }
    expect(emailed.results || emailed.staff).toBe(true)
    expect({ results: !status.results.done, staff: !status.staff.done }).toEqual(emailed)
  })

  it('an Overall never given is the Overview’s alone: many never have one', () => {
    const data = without((r) => delete r.g1.overall)
    expect(overview(data).status.results).toEqual({ done: false, detail: '5 of 6 entered' })
    expect(resultsToFinish(checkCompetition({}, data), data)).toEqual([])
  })
})
