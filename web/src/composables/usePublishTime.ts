import { computed, shallowRef, watch, type Ref } from 'vue'
import { useCompetitionLinks, useLinkSync } from '@/composables/useCompetitionLinks'
import { fetchCompetitionMeta } from '@/lib/competitionMeta'
import { publishTimeOf, publishTimeText } from '@/lib/publishTime'
import type { Competition } from '@/types/competition'

/**
 * For its public pages: when an unpublished competition says it'll be
 * published, in words, or null. One that takes Published from its linked main
 * one (ADR 0007) is published when that is, so it's that one's time.
 */
export function usePublishTime(competitionId: Ref<string>, competition: Ref<Competition | null>) {
  const { setOf } = useCompetitionLinks()
  const mainId = computed(() => {
    const c = competition.value
    const main = c && c.published !== true && c.listed === true ? setOf(competitionId.value)?.primary : null
    return main && main !== competitionId.value ? main : null
  })
  const takes = shallowRef<ReturnType<typeof useLinkSync>['takes'] | null>(null)
  const main = shallowRef<Competition | null>(null)
  watch(
    mainId,
    async (id) => {
      main.value = null
      if (!id) return
      takes.value = useLinkSync().takes
      const record = await fetchCompetitionMeta(id).catch(() => null)
      if (mainId.value === id) main.value = record as Competition | null
    },
    { immediate: true },
  )
  const from = computed(() => (mainId.value && takes.value?.(competitionId.value, 'visibility') ? main.value : competition.value))
  return computed(() => {
    const clock = publishTimeOf(from.value)
    return clock && publishTimeText(clock)
  })
}
