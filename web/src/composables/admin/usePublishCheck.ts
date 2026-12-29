import { useManagedCompetition } from '@/composables/admin/useManagedCompetition'
import { useLinkSync, useLinkedSet } from '@/composables/useCompetitionLinks'
import { confirm } from '@/lib/admin/feedback'
import { DEMO_ID } from '@/lib/demo/store'
import { nowMs } from '@/lib/now'
import { publishAlerts } from '@shared/publishTime'

/**
 * Turning Published on asks first: its followers are alerted at once, and that
 * can't be unsent. Resolves true to go ahead (always, when turning it off).
 */
export function usePublishCheck() {
  const m = useManagedCompetition()
  const { set, members, primary } = useLinkedSet(m.competitionId)
  const { takes } = useLinkSync()

  return async function okToPublish(on: boolean): Promise<boolean> {
    if (!on) return true
    const id = m.competitionId.value
    const demo = id === DEMO_ID
    // The main one of a linked set publishes those that share it (ADR 0007).
    const others = primary.value === id ? (set.value?.ids ?? []).filter((x) => x !== id && takes(x, 'visibility')) : []
    const record = (x: string) => members.value.find((c) => c.id === x)
    const alerts = !demo && [m.competition.value?.date, ...others.map((x) => record(x)?.date)].some((date) => publishAlerts(date, nowMs()))

    const lines = [
      demo
        ? 'On a real competition, everyone will see the dancers, schedule, and results, and followers are notified.'
        : 'Everyone will see the dancers, schedule, and results.',
      // (Once: publishing it again later tells nobody twice.)
      alerts && 'Followers are notified once, right away.',
      others.length === 1 && `${record(others[0])?.name?.trim() || 'The other one'} will be published too.`,
      others.length > 1 && `The ${others.length} others will be published too.`,
    ]
    const ok = await confirm({
      title: 'Publish this competition?',
      message: lines.filter(Boolean).join(' '),
      demoOnly: demo,
      confirmLabel: 'Publish',
    })
    return ok && m.competitionId.value === id
  }
}
