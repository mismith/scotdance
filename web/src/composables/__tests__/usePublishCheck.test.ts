import { computed, reactive, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { planPublished } from '@shared/plans/details'

// Turning Published on asks first (usePublishCheck), through the switch
// Manage uses for it: what it says, and that nothing is saved until Publish.

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

const id = ref('c1')
const info = ref<Record<string, unknown>>({})
const writePlan = vi.fn(async (p: ReturnType<typeof planPublished>) => void (info.value = { ...info.value, ...p.info }))
vi.mock('@/composables/admin/useManagedCompetition', () => ({
  useManagedCompetition: () => ({ competitionId: id, competition: info, writePlan }),
}))
const links = reactive({ primary: null as string | null, ids: [] as string[], own: [] as string[], members: [] as object[] })
vi.mock('@/composables/useCompetitionLinks', () => ({
  useLinkedSet: () => ({ set: computed(() => links), members: computed(() => links.members), primary: computed(() => links.primary) }),
  useLinkSync: () => ({ takes: (x: string) => !links.own.includes(x) }),
}))
vi.mock('@/composables/admin/useSharedParts', () => ({ useSharedSheet: () => null }))
vi.mock('@/lib/admin/write', () => ({ canEdit: computed(() => true), friendlyError: () => 'That change didn’t save.' }))
vi.mock('@/lib/demo/store', () => ({ DEMO_ID: 'demo' }))

const { default: SwitchField } = await import('@/components/admin/SwitchField.vue')
const { usePublishCheck } = await import('@/composables/admin/usePublishCheck')
const { confirmRequest } = await import('@/lib/admin/feedback')

function render() {
  const w = mount({
    components: { SwitchField },
    setup() {
      const okToPublish = usePublishCheck()
      const save = async (on: boolean) => (await okToPublish(on)) && writePlan(planPublished(on))
      return { info, save }
    },
    template: '<SwitchField :model-value="!!info.published" label="Published" :save="save" />',
  })
  const toggle = w.get('[role=switch]')
  return { w, toggle, tap: async () => { await toggle.trigger('click'); await flushPromises() } }
}
async function asked(competition: Record<string, unknown>) {
  info.value = competition
  await render().tap()
  return confirmRequest.value
}

beforeEach(() => {
  confirmRequest.value = null
  writePlan.mockClear()
  id.value = 'c1'
  info.value = { date: day(10) }
  Object.assign(links, { primary: null, ids: [], own: [], members: [] })
})

describe('publishing', () => {
  it('asks, then saves', async () => {
    const { toggle, tap } = render()
    await tap()
    expect(confirmRequest.value).toMatchObject({
      title: 'Publish this competition?',
      message: 'Everyone will see the dancers, schedule, and results. Followers are notified once, right away.',
      confirmLabel: 'Publish',
    })
    expect(writePlan).not.toHaveBeenCalled()
    expect(toggle.attributes('aria-checked')).toBe('false')
    confirmRequest.value!.resolve(true)
    await flushPromises()
    expect(writePlan).toHaveBeenCalledExactlyOnceWith(planPublished(true))
    expect(toggle.attributes('aria-checked')).toBe('true')
  })

  it('cancelled, saves nothing and leaves the switch off, ready to try again', async () => {
    const { w, toggle, tap } = render()
    await tap()
    confirmRequest.value!.resolve(false)
    await flushPromises()
    expect(writePlan).not.toHaveBeenCalled()
    expect(toggle.attributes('aria-checked')).toBe('false')
    expect(toggle.attributes('aria-busy')).toBeUndefined()
    expect(w.find('[role=alert]').exists()).toBe(false)
    await tap()
    expect(confirmRequest.value).not.toBeNull()
  })

  it('turning it off doesn’t ask', async () => {
    info.value = { date: day(10), published: true }
    await render().tap()
    expect(confirmRequest.value).toBeNull()
    expect(writePlan).toHaveBeenCalledExactlyOnceWith(planPublished(false))
  })

  it('saves nothing if another competition is open by the time it’s answered', async () => {
    await render().tap()
    id.value = 'c2'
    confirmRequest.value!.resolve(true)
    await flushPromises()
    expect(writePlan).not.toHaveBeenCalled()
  })
})

describe('what it says', () => {
  it('no notifications for an old one, or one with no date', async () => {
    const message = 'Everyone will see the dancers, schedule, and results.'
    expect((await asked({ date: day(-30) }))?.message).toBe(message)
    expect((await asked({}))?.message).toBe(message)
  })

  it('the main one of a linked set publishes those that share it', async () => {
    Object.assign(links, { primary: 'c1', ids: ['c1', 'c2'], members: [{ id: 'c2', name: 'Saturday Classic', date: day(11) }] })
    expect((await asked({ date: day(10) }))?.message).toMatch(/right away\. Saturday Classic will be published too\.$/)
    // Yesterday's news here, but not there.
    expect((await asked({ date: day(-30) }))?.message).toMatch(/Followers are notified/)
    links.ids = ['c1', 'c2', 'c3', 'c4']
    links.own = ['c4']
    expect((await asked({ date: day(10) }))?.message).toMatch(/The 2 others will be published too\.$/)
    links.own = ['c2', 'c3', 'c4']
    expect((await asked({ date: day(10) }))?.message).not.toMatch(/too/)
  })

  it('one that isn’t the main one publishes only itself', async () => {
    Object.assign(links, { primary: 'c2', ids: ['c1', 'c2', 'c3'], own: ['c1'] })
    expect((await asked({ date: day(10) }))?.message).not.toMatch(/too/)
  })

  it('the demo says what a real one does, as the demo', async () => {
    id.value = 'demo'
    expect(await asked({ date: day(0) })).toMatchObject({
      demoOnly: true,
      message: 'On a real competition, everyone will see the dancers, schedule, and results, and followers are notified.',
    })
  })
})
