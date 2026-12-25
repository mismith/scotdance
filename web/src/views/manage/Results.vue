<script setup lang="ts">
import { isWinnable } from '@/lib/trophyEvents'
import { isTeam, memberName, teamMembers } from '@/lib/entries'
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { ChevronDown, ChevronRight, CircleCheck, ClipboardList, Download, EyeOff, Plus, Trophy } from '@lucide/vue'
import EmptyState from '@/components/EmptyState.vue'
import MasterDetail from '@/components/admin/MasterDetail.vue'
import ResultStatus from '@/components/admin/ResultStatus.vue'
import ResultsEntry from '@/components/admin/ResultsEntry.vue'
import SectionHeader from '@/components/admin/SectionHeader.vue'
import SectionMenu from '@/components/admin/SectionMenu.vue'
import Button from '@/components/ui/Button.vue'
import { rowsOpen } from '@/lib/settle'
import { useHideTab } from '@/composables/admin/useHideTab'
import { useManageBack } from '@/composables/admin/useManageBack'
import { useManagedCompetition, type MTrophyEvent, type MGroup } from '@/composables/admin/useManagedCompetition'
import { useSplit } from '@/composables/admin/useWide'
import { canEdit } from '@/lib/admin/write'
import { CALLBACKS, OVERALL, danceState, dancingNow, needsFixing, parsePlacings, placeAt, resultRows, scheduleTurns, stateLabel, trophyEventRows } from '@/lib/admin/results'
import { competitionPhase } from '@/lib/dancerDay'
import { sheetPages } from '@/lib/sheets'

const route = useRoute()
const m = useManagedCompetition()
const split = useSplit()
const hideTab = useHideTab('results')

const groupId = computed(() => (route.params.groupId ? String(route.params.groupId) : null))
const danceId = computed(() => (route.params.danceId ? String(route.params.danceId) : CALLBACKS))

// Only enter results for what's listed: a removed dance (or an old link)
// would otherwise save placings nobody can see.
const openGroup = computed(() => (groupId.value ? (m.groupsById.value.get(groupId.value) ?? null) : null))
// A trophy event has one list of placings (its Overall), opened the same way,
// and a danced one has callbacks before it, as an age group does.
const openTrophyEvent = computed(() => (groupId.value ? (m.trophyEventsById.value.get(groupId.value) ?? null) : null))
const openTrophyEventStep = computed(() => {
  const a = openTrophyEvent.value
  return a && trophyEventRows(a).some((r) => r.id === danceId.value) ? danceId.value : OVERALL
})

// On tablets and laptops (md to xl) the list folds away while a dance is
// open, so the dancers and Placed get the width; the entry's header picks
// the age group and dance instead, and Back returns to the list.
useManageBack(() =>
  groupId.value && split.value ? { to: { name: 'manage.results', params: { competitionId: m.competitionId.value } }, label: 'Results' } : null,
)

const danceRows = (g: MGroup) => resultRows(g, m.groupDances(g.id))
const danceIds = (g: MGroup) => danceRows(g).map((d) => d.id)

/** A danced trophy event's callbacks and dance, entered so far. */
function trophyEventProgress(a: MTrophyEvent) {
  const ids = trophyEventRows(a).map((r) => r.id)
  return { done: ids.filter((id) => danceState(m.results.value[a.id]?.[id]) !== 'todo').length, total: ids.length }
}

function progress(g: MGroup) {
  const ids = danceIds(g)
  const done = ids.filter((id) => danceState(m.results.value[g.id]?.[id]) !== 'todo').length
  return { done, total: ids.length }
}

// On competition day, which age groups are dancing now (in list order, not
// reordered: the list stays where the volunteer expects it).
const live = computed(() =>
  competitionPhase(m.competition.value?.date, m.schedule.value) === 'today'
    ? dancingNow(scheduleTurns(m.schedule.value, m.platforms.value), m.results.value, new Set(m.trophyEvents.value.map((a) => a.id)))
    : new Set<string>(),
)
const stateOf = (groupId: string, danceId: string) => danceState(m.results.value[groupId]?.[danceId])
const hasPlaceholder = (groupId: string, danceId: string) => needsFixing(m.results.value[groupId]?.[danceId], m.points.value[groupId]?.[danceId]?.combined)
// Which dances have a judges' sheet, so organisers can see what's still to add.
const hasSheet = (groupId: string, danceId: string) => sheetPages(m.sheets.value, groupId, danceId).length > 0
const sheetsIn = (g: MGroup) => danceRows(g).filter((d) => hasSheet(g.id, d.id)).length

// Which age groups are open, remembered on this device. The first (or the
// one being entered) opens by default.
const EXPANDED_KEY = 'manage.results.expanded'
const expanded = ref<Record<string, boolean>>({})
try {
  expanded.value = JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? '{}')
} catch {
  expanded.value = {}
}
const isExpanded = (id: string) => expanded.value[id] ?? (id === groupId.value || id === m.groups.value[0]?.id || m.groups.value.length === 1)
function toggle(id: string) {
  expanded.value = { ...expanded.value, [id]: !isExpanded(id) }
  try {
    localStorage.setItem(EXPANDED_KEY, JSON.stringify(expanded.value))
  } catch {
    // Private browsing: just don't remember.
  }
}
watch(groupId, (id) => {
  if (id && !isExpanded(id)) expanded.value = { ...expanded.value, [id]: true }
})

// A trophy event reads as done when its last step is (the placings).
const trophyEventState = (a: MTrophyEvent) => stateOf(a.id, OVERALL)
/** Where to open it: the first step not entered yet (who's dancing, then the placings). */
const trophyEventStart = (a: MTrophyEvent) => trophyEventRows(a).find((r) => stateOf(a.id, r.id) === 'todo')?.id ?? OVERALL
const trophyEventSubtitle = (a: MTrophyEvent) => {
  const n = trophyEventDancers(a)
  const dance = a.danceId ? m.dancesById.value.get(a.danceId)?.label : null
  return [`${n} ${n === 1 ? 'dancer' : 'dancers'}`, dance, a.openTo].filter(Boolean).join(' · ')
}
const trophyEventDancers = (a: MTrophyEvent) => m.trophyEventDancers(a.id).length

const totals = computed(() => {
  let done = 0
  let total = 0
  for (const g of m.groups.value) {
    const p = progress(g)
    done += p.done
    total += p.total
  }
  // Each trophy event is one more list to enter, once someone can win it (and
  // a danced one has callbacks too).
  for (const a of m.trophyEvents.value.filter(isWinnable)) {
    for (const r of trophyEventRows(a)) {
      total += 1
      if (stateOf(a.id, r.id) !== 'todo') done += 1
    }
  }
  return { done, total }
})

// A spreadsheet of every placing, for the organisers' records.
function exportCsv() {
  // Teams' and studios' columns only when there are any, so a sheet is as it always was otherwise.
  const anyTeam = m.dancers.value.some((d) => isTeam(d))
  const anyStudio = m.dancers.value.some((d) => d.studio)
  const rows: string[][] = [
    ['Category', 'Age group', 'Dance', 'Place', 'Number', 'First name', 'Last name', 'Location', ...(anyTeam ? ['Routine', 'Dancers'] : []), ...(anyStudio ? ['Studio'] : [])],
  ]
  for (const g of m.groups.value) {
    for (const { id, label: name } of danceRows(g)) {
      const row = (dancerId: string, place: string) => {
        const d = m.dancersById.value.get(dancerId)
        // A team: its name and dancers in their own columns (its first and last name are only v3's copy).
        const team = d && isTeam(d)
        return [
          g.category?.label ?? '',
          g.name ?? '',
          name,
          place,
          d?.num ?? '?',
          team ? '' : (d?.firstName ?? ''),
          team ? '' : (d?.lastName ?? ''),
          d?.location ?? '',
          ...(anyTeam ? [team ? d.label : '', team ? teamMembers(d).map(([, x]) => memberName(x)).join(', ') : ''] : []),
          ...(anyStudio ? [d?.studio ?? ''] : []),
        ]
      }
      const p = parsePlacings(m.results.value[g.id]?.[id])
      p.entries.forEach((e, i) => rows.push(row(e.id, id === CALLBACKS ? '' : String(placeAt(i, p) ?? ''))))
      // Championship points too, as the old export had them.
      const pointed = new Set(Object.values(m.points.value[g.id]?.[id] ?? {}).flat())
      for (const dancerId of pointed) rows.push(row(dancerId, 'Point'))
    }
  }
  // Trophy events last: their name in the age group column, no dance, and (in
  // a column only they need) the age group each dancer entered, since one
  // trophy event's placings mix age groups.
  const trophyEventRows: string[][] = []
  for (const a of m.trophyEvents.value) {
    const p = parsePlacings(m.results.value[a.id]?.[OVERALL])
    for (const [i, e] of p.entries.entries()) {
      const d = m.dancersById.value.get(e.id)
      trophyEventRows.push(['Trophy event', a.label, '', String(placeAt(i, p) ?? ''), d?.num ?? '?', d?.firstName ?? '', d?.lastName ?? '', d?.location ?? '', d?.group?.label ?? ''])
    }
  }
  if (trophyEventRows.length) {
    rows[0].push('Their age group')
    for (const r of rows.slice(1)) r.push('')
    rows.push(...trophyEventRows)
  }
  const csv = rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n')
  const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${(m.competition.value?.name ?? 'results').replace(/[^\w-]+/g, ' ').trim()} results.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
</script>

<template>
  <MasterDetail :show-detail="!!groupId" :class="groupId && 'md:max-xl:grid-cols-1! md:max-xl:[&>section:first-child]:hidden'">
    <template #list>
      <div class="space-y-6 p-4 pb-[calc(2rem+var(--safe-bottom))]">
        <SectionHeader title="Results" :count="!hideTab.hidden.value && totals.total ? `${totals.done} of ${totals.total} entered` : null">
          <!-- What's rarely needed. Hiding the tab deletes what's entered
               (after asking), so it's tucked away here, set apart in red. -->
          <template v-if="!hideTab.hidden.value && m.groups.value.length" #actions>
            <SectionMenu v-slot="{ row, close }" label="More for results">
              <button v-if="totals.done" type="button" :class="row" @click="close(); exportCsv()">
                <Download class="text-primary size-5 shrink-0" /> Download all results
              </button>
              <div v-if="totals.done" role="separator" class="bg-border mx-4 my-1 h-px" />
              <button type="button" :class="[row, 'text-destructive']" :disabled="!canEdit" @click="close(); hideTab.hide()">
                <EyeOff class="size-5 shrink-0" /> Hide the Results tab
              </button>
            </SectionMenu>
          </template>
        </SectionHeader>

        <!-- The end of the day: say so, with what comes next. -->
        <div
          v-if="!hideTab.hidden.value && totals.total && totals.done === totals.total"
          class="bg-done text-done-foreground flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl py-2 pr-2 pl-4"
        >
          <CircleCheck class="size-5 shrink-0" aria-hidden="true" />
          <p class="min-w-0 flex-1 py-1.5 font-semibold">Every result is in.</p>
          <Button @click="exportCsv()"><Download /> Download all results</Button>
        </div>

        <EmptyState v-if="hideTab.hidden.value" :icon="Trophy" title="Results are hidden" description="The competition page has no Results tab.">
          <Button variant="primary" :disabled="!canEdit" @click="hideTab.show()">Show the Results tab</Button>
        </EmptyState>
        <EmptyState
          v-else-if="!m.groups.value.length"
          :icon="Trophy"
          title="No age groups yet"
          description="Add age groups and their dancers first, then enter results here."
        >
          <Button variant="primary" :to="{ name: 'manage.groups', params: { competitionId: m.competitionId.value } }"><Plus /> Add age groups</Button>
          <template #footer>
            Not publishing results here?
            <button type="button" :disabled="!canEdit" class="text-primary font-semibold underline-offset-2 hover:underline disabled:opacity-(--disabled-opacity)" @click="hideTab.hide()">
              Hide the Results tab
            </button>
          </template>
        </EmptyState>

        <ul v-else class="rows-engraved -mx-4 [--inset:1rem] [--inset-end:1rem] [interpolate-size:allow-keywords]">
          <li v-for="g in m.groups.value" :key="g.id" class="rows-engraved">
            <button
              type="button"
              :aria-expanded="isExpanded(g.id)"
              class="press-row focus-inset flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left"
              @click="toggle(g.id)"
            >
              <span class="min-w-0 flex-1">
                <span class="flex items-center gap-2">
                  <span class="truncate text-base font-semibold">{{ g.label }}</span>
                  <CircleCheck v-if="progress(g).done === progress(g).total" class="text-done-foreground size-4.5 shrink-0" aria-hidden="true" />
                  <span v-if="live.has(g.id)" class="bg-live-paper text-live text-caption inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full px-2">
                    <span class="bg-live size-1.5 rounded-full motion-safe:animate-[live-pulse_2s_infinite]" aria-hidden="true" />
                    Dancing now
                  </span>
                </span>
                <span class="text-muted-foreground block text-sm">
                  {{ m.groupDancers(g.id).length }} dancers · {{ progress(g).done }} of {{ progress(g).total }} entered{{ sheetsIn(g) ? ` · ${sheetsIn(g)} judges’ ${sheetsIn(g) === 1 ? 'sheet' : 'sheets'}` : '' }}
                </span>
                <span class="mt-1.5 mb-0.5 block h-[3px] overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--foreground)_8%,transparent)]" aria-hidden="true">
                  <span
                    class="bg-primary-fill block h-full rounded-full transition-[width] duration-(--dur-slow) ease-standard"
                    :style="{ width: `${(progress(g).done / progress(g).total) * 100}%` }"
                  />
                </span>
              </span>
              <ChevronDown :class="['text-muted-foreground size-5 shrink-0 transition-transform', isExpanded(g.id) && 'rotate-180']" />
            </button>
            <Transition v-bind="rowsOpen">
              <ul v-if="isExpanded(g.id)" class="rows-engraved [--inset:3.5rem]">
              <template v-for="d in danceRows(g)" :key="d.id">
              <li>
                <RouterLink
                  :to="{ name: 'manage.results', params: { competitionId: m.competitionId.value, groupId: g.id, danceId: d.id } }"
                  :replace="split"
                  :aria-current="groupId === g.id && danceId === d.id ? 'true' : undefined"
                  :aria-label="`${d.label}, ${stateLabel(stateOf(g.id, d.id), hasPlaceholder(g.id, d.id))}${hasSheet(g.id, d.id) ? ', judges’ sheet added' : ''}`"
                  :class="[
                    'press-row focus-inset flex min-h-13 items-center gap-3 py-1.5 pr-3 pl-6',
                    groupId === g.id && danceId === d.id ? 'bg-blue-paper' : hasPlaceholder(g.id, d.id) && 'bg-next/40',
                    hasPlaceholder(g.id, d.id) && 'relative bg-[repeating-linear-gradient(135deg,transparent_0_9px,color-mix(in_oklab,var(--next-foreground)_7%,transparent)_9px_11px)] before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-[repeating-linear-gradient(135deg,var(--next-foreground)_0_3px,transparent_3px_6px)]',
                  ]"
                >
                  <ResultStatus :state="stateOf(g.id, d.id)" :fix="hasPlaceholder(g.id, d.id)" />
                  <span class="text-callout min-w-0 flex-1 truncate font-medium">{{ d.label }}</span>
                  <ClipboardList v-if="hasSheet(g.id, d.id)" class="text-muted-foreground size-4.5 shrink-0" aria-hidden="true" />
                  <Trophy v-if="d.id === OVERALL" class="text-muted-foreground size-4.5 shrink-0" />
                  <ChevronRight class="text-muted-foreground size-5 shrink-0 md:hidden" />
                </RouterLink>
              </li>
              <!-- Where its dances would be, until they're chosen. -->
              <li v-if="d.id === CALLBACKS && !m.groupDances(g.id).length">
                <RouterLink
                  :to="{ name: 'manage.groups', params: { competitionId: m.competitionId.value, itemId: g.id } }"
                  class="press-row focus-inset text-muted-foreground flex min-h-13 items-center gap-3 py-1.5 pr-3 pl-14 text-base"
                >
                  <span class="min-w-0 flex-1">No dances yet. <span class="text-primary font-semibold">Choose dances</span></span>
                  <ChevronRight class="size-5 shrink-0" />
                </RouterLink>
              </li>
              </template>
              </ul>
            </Transition>
          </li>

          <!-- Trophies across age groups: one list of placings each -->
          <li v-if="m.trophyEvents.value.length" class="rows-engraved">
            <h2 class="text-heading px-4 pt-4 pb-2">Trophy events</h2>
            <ul class="rows-engraved">
              <li v-for="a in m.trophyEvents.value" :key="a.id" class="rows-engraved">
                <!-- Danced: callbacks and its dance, listed as an age group's are. -->
                <template v-if="trophyEventRows(a).length > 1">
                  <button
                    type="button"
                    :aria-expanded="isExpanded(a.id)"
                    class="press-row focus-inset flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left"
                    @click="toggle(a.id)"
                  >
                    <span class="min-w-0 flex-1">
                      <span class="flex items-center gap-2">
                        <span class="truncate text-base font-semibold">{{ a.label }}</span>
                        <CircleCheck v-if="trophyEventProgress(a).done === trophyEventProgress(a).total" class="text-done-foreground size-4.5 shrink-0" aria-hidden="true" />
                        <span v-if="live.has(a.id)" class="bg-live-paper text-live text-caption inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full px-2">
                          <span class="bg-live size-1.5 rounded-full motion-safe:animate-[live-pulse_2s_infinite]" aria-hidden="true" />
                          Dancing now
                        </span>
                      </span>
                      <span class="text-muted-foreground block text-sm">
                        {{ m.trophyEventDancers(a.id).length }} dancers · {{ trophyEventProgress(a).done }} of {{ trophyEventProgress(a).total }} entered
                      </span>
                      <span class="mt-1.5 mb-0.5 block h-[3px] overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--foreground)_8%,transparent)]" aria-hidden="true">
                        <span
                          class="bg-primary-fill block h-full rounded-full transition-[width] duration-(--dur-slow) ease-standard"
                          :style="{ width: `${(trophyEventProgress(a).done / trophyEventProgress(a).total) * 100}%` }"
                        />
                      </span>
                    </span>
                    <ChevronDown :class="['text-muted-foreground size-5 shrink-0 transition-transform', isExpanded(a.id) && 'rotate-180']" />
                  </button>
                  <Transition v-bind="rowsOpen">
                  <ul v-if="isExpanded(a.id)" class="rows-engraved [--inset:3.5rem]">
                    <li v-for="r in trophyEventRows(a, m.dancesById.value.get(a.danceId ?? '')?.label)" :key="r.id">
                      <RouterLink
                        :to="{ name: 'manage.results', params: { competitionId: m.competitionId.value, groupId: a.id, danceId: r.id } }"
                        :replace="split"
                        :aria-current="groupId === a.id && openTrophyEventStep === r.id ? 'true' : undefined"
                        :aria-label="`${a.label}, ${r.label}, ${stateLabel(stateOf(a.id, r.id), hasPlaceholder(a.id, r.id))}`"
                        :class="[
                          'press-row focus-inset flex min-h-13 items-center gap-3 py-1.5 pr-3 pl-6',
                          groupId === a.id && openTrophyEventStep === r.id ? 'bg-blue-paper' : hasPlaceholder(a.id, r.id) && 'bg-next/40',
                          hasPlaceholder(a.id, r.id) && 'relative bg-[repeating-linear-gradient(135deg,transparent_0_9px,color-mix(in_oklab,var(--next-foreground)_7%,transparent)_9px_11px)] before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-[repeating-linear-gradient(135deg,var(--next-foreground)_0_3px,transparent_3px_6px)]',
                        ]"
                      >
                        <ResultStatus :state="stateOf(a.id, r.id)" :fix="hasPlaceholder(a.id, r.id)" />
                        <span class="text-callout min-w-0 flex-1 truncate font-medium">{{ r.label }}</span>
                        <ChevronRight class="text-muted-foreground size-5 shrink-0 md:hidden" />
                      </RouterLink>
                    </li>
                  </ul>
                  </Transition>
                </template>
                <RouterLink
                  v-else
                  :to="{ name: 'manage.results', params: { competitionId: m.competitionId.value, groupId: a.id, danceId: trophyEventStart(a) } }"
                  :replace="split"
                  :aria-current="groupId === a.id ? 'true' : undefined"
                  :aria-label="`${a.label}, ${stateLabel(trophyEventState(a), hasPlaceholder(a.id, OVERALL))}`"
                  :class="[
                    'press-row focus-inset flex min-h-14 items-center gap-3 px-4 py-2',
                    groupId === a.id ? 'bg-blue-paper' : hasPlaceholder(a.id, OVERALL) && 'bg-next/40',
                    hasPlaceholder(a.id, OVERALL) && 'relative bg-[repeating-linear-gradient(135deg,transparent_0_9px,color-mix(in_oklab,var(--next-foreground)_7%,transparent)_9px_11px)] before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-[repeating-linear-gradient(135deg,var(--next-foreground)_0_3px,transparent_3px_6px)]',
                  ]"
                >
                  <ResultStatus :state="trophyEventState(a)" :fix="hasPlaceholder(a.id, OVERALL)" />
                  <span class="min-w-0 flex-1">
                    <span class="flex items-center gap-2">
                        <span class="text-callout truncate font-medium">{{ a.label }}</span>
                        <span v-if="live.has(a.id)" class="bg-live-paper text-live text-caption inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full px-2">
                          <span class="bg-live size-1.5 rounded-full motion-safe:animate-[live-pulse_2s_infinite]" aria-hidden="true" />
                          Dancing now
                        </span>
                      </span>
                    <span class="text-muted-foreground block truncate text-sm">{{ trophyEventSubtitle(a) }}</span>
                  </span>
                  <Trophy class="text-muted-foreground size-4.5 shrink-0" />
                  <ChevronRight class="text-muted-foreground size-5 shrink-0 md:hidden" />
                </RouterLink>
              </li>
            </ul>
          </li>
        </ul>

      </div>
    </template>

    <template #empty>
      <div class="hidden h-full items-center justify-center md:flex">
        <EmptyState
          v-if="!hideTab.hidden.value && m.groups.value.length"
          :icon="Trophy"
          :title="m.trophyEvents.value.length ? 'Choose an age group or trophy event' : 'Choose an age group'"
          :description="m.trophyEvents.value.length ? 'Enter callbacks, placings, and points here, and who won each trophy event.' : 'Enter its callbacks, placings, and points here.'"
        />
      </div>
    </template>

    <template #detail>
      <ResultsEntry v-if="openTrophyEvent" :key="openTrophyEvent.id" :group-id="openTrophyEvent.id" :dance-id="openTrophyEventStep" />
      <ResultsEntry v-else-if="openGroup && danceIds(openGroup).includes(danceId)" :key="openGroup.id" :group-id="openGroup.id" :dance-id="danceId" />
      <EmptyState v-else-if="openGroup" :icon="Trophy" title="This dance isn’t in this age group any more" description="Choose another from the list." />
      <EmptyState v-else :icon="Trophy" title="This age group isn’t here any more" description="Choose another from the list." />
    </template>
  </MasterDetail>
</template>
