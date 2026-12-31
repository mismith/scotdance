<script setup lang="ts">
import { entryLine } from '@/lib/entries'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch, watchEffect } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { createReusableTemplate, useMediaQuery } from '@vueuse/core'
import { ChevronDown, ChevronRight, ChevronUp, CircleAlert, CircleCheck, CloudOff, Diamond, ListOrdered, Search, Trophy, X } from '@lucide/vue'
import Dialog from '@/components/Dialog.vue'
import EmptyState from '@/components/EmptyState.vue'
import Medal from '@/components/Medal.vue'
import HelpTip from '@/components/admin/HelpTip.vue'
import NumberTile from '@/components/admin/NumberTile.vue'
import OffReason from '@/components/admin/OffReason.vue'
import PlacedList from '@/components/admin/PlacedList.vue'
import ResultStatus from '@/components/admin/ResultStatus.vue'
import SheetField from '@/components/admin/SheetField.vue'
import Button from '@/components/ui/Button.vue'
import Segmented from '@/components/ui/Segmented.vue'
import Switch from '@/components/ui/Switch.vue'
import { useManagedCompetition } from '@/composables/admin/useManagedCompetition'
import { useSplit } from '@/composables/admin/useWide'
import { confirm, toast } from '@/lib/admin/feedback'
import { canEdit, friendlyError, saveState } from '@/lib/admin/write'
import { competitionPhase } from '@/lib/dancerDay'
import { selectionHaptic, tapHaptic } from '@/lib/haptics'
import { getOrdinalSuffix } from '@/lib/results'
import { isDanced } from '@/lib/trophyEvents'
import { isChampionshipName, isPrimaryCategory } from '@/types/competition'
import { noneLabel as noneLabelFor, planNoCallbackRound, planNoResults, planPlace, planPoint, planReorderPlacings, planReplacePlaceholder, planReverse, planTakeOut, planTie, resultName } from '@shared/plans/results'
import { planSetNotChampionship } from '@shared/plans/membership'
import type { Plan } from '@shared/plans/types'
import {
  CALLBACKS,
  OVERALL,
  danceState,
  dancingNow,
  isPlaceholderId,
  isTied,
  needsFixing,
  newPlaceholderId,
  parsePlacings,
  placeAt,
  resultRows,
  resultsOrder,
  scheduleTurns,
  stateLabel,
  tapGuard,
  trophyEventRows,
  type Entry,
  type Placings,
} from '@/lib/admin/results'

// One dance's results, the same way as the old admin: tap dancers in the
// order they placed (tap again to take them out), drag to fix the order and
// switch on Tie where two share a place. Callbacks come first; each dance
// then lists only the dancers called back. A "?" stands in for a dancer whose
// number was missed, so entry can carry on and be fixed later. Taking a
// dancer out, moving one, replacing a "?" and changing Lowest place first
// each offer Undo.
//
// A trophy event (Dancer of the Day…) is entered the same way: its groupId is
// the trophy event's id, and its one list of placings is its Overall, picked
// from the dancers in the age groups it's open to (no points). A danced one
// has callbacks first, as an age group does.

const props = defineProps<{ groupId: string; danceId: string }>()

const m = useManagedCompetition()
const router = useRouter()
const uid = useId()

const group = computed(() => m.groupsById.value.get(props.groupId) ?? null)
const trophyEvent = computed(() => m.trophyEventsById.value.get(props.groupId) ?? null)
const isTrophyEvent = computed(() => !!trophyEvent.value)
/** The age group or trophy event being entered. */
const subject = computed(() => trophyEvent.value ?? group.value)
const isCallbacks = computed(() => props.danceId === CALLBACKS)
const isOverall = computed(() => props.danceId === OVERALL)
const isDance = computed(() => !isCallbacks.value && !isOverall.value)
const kind = computed(() => (isCallbacks.value ? 'callbacks' : isOverall.value ? 'overall' : 'dance'))
const danceName = computed(() => resultName(m.state.value, props.groupId, props.danceId))
// The heading: what this step is (a danced trophy event's callbacks or dance),
// with the age group (or trophy event) under it.
const trophyDance = computed(() => (trophyEvent.value?.danceId ? m.dancesById.value.get(trophyEvent.value.danceId)?.label : null))
const heading = computed(() => (trophyEvent.value && isCallbacks.value ? 'Callbacks' : (trophyDance.value ?? danceName.value)))
const subheading = computed(() => (trophyEvent.value ? (trophyEvent.value.danceId ? trophyEvent.value.label : trophyEvent.value.openTo) : group.value?.label))

// A championship class that ran as a regular competition (too few dancers
// turned up): its results say so.
function setNotChampionship(on: boolean) {
  const { data, summary } = planSetNotChampionship(m.state.value, props.groupId, on)
  m.writeData(data, summary).catch((e) => toast(friendlyError(e), { tone: 'error' }))
}
// Always build on the latest stored value: another device may have changed it.
const rawNow = () => m.results.value[props.groupId]?.[props.danceId]
const placings = computed<Placings>(() => parsePlacings(rawNow()))
const markedNone = computed(() => rawNow() === false)
// Said generally: it also covers a dance that didn't run, or an Overall
// that wasn't given.
const noneLabel = computed(() => noneLabelFor(m.state.value, props.groupId, props.danceId))

const TABS = [
  { value: 'placings', label: 'Placings' },
  { value: 'points', label: 'Points' },
] as const
const tab = ref<'placings' | 'points'>('placings')
const pickingReverse = ref(false)
watch(tab, () => (pickingReverse.value = false))
watch(
  () => props.danceId,
  () => {
    tab.value = 'placings'
    pickingReverse.value = false
    fixing.value = null
    placedOpen.value = false
  },
)

const groupDancers = computed(() => (isTrophyEvent.value ? m.trophyEventDancers(props.groupId) : m.groupDancers(props.groupId)))
// Dances and Overall place only the dancers called back, so callbacks come
// first: until they're entered there's no one to place (a missed step, not
// "everyone"). Marked "No callbacks" (there wasn't a callback round), it's
// everyone in the age group.
const callbacksRaw = computed(() => m.results.value[props.groupId]?.[CALLBACKS])
const calledBackIds = computed(() => new Set(parsePlacings(callbacksRaw.value).entries.map((e) => e.id)))
// (A trophy event where everyone dances has no callbacks: everyone it's open to can place.)
const noCallbackRound = computed(() => (trophyEvent.value ? !isDanced(trophyEvent.value) : false) || callbacksRaw.value === false)
const calledBack = computed(() =>
  noCallbackRound.value ? groupDancers.value : groupDancers.value.filter((d) => calledBackIds.value.has(d.id)),
)
const callbacksFirst = computed(() => !isCallbacks.value && tab.value === 'placings' && !noCallbackRound.value && !calledBackIds.value.size)
const candidates = computed(() => (isCallbacks.value || tab.value === 'points' ? groupDancers.value : calledBack.value))

const placedIndex = computed(() => new Map(placings.value.entries.map((e, i) => [e.id, i])))
const pointedIds = computed(() => m.points.value[props.groupId]?.[props.danceId]?.combined ?? [])
const pointed = computed(() => new Set(pointedIds.value))
// Primary has no championship points, as it has no overall. Any stored
// anyway (by an older app) still show, so they can be taken away.
const offersPoints = computed(() => !isTrophyEvent.value && (!isPrimaryCategory(group.value?.category?.name) || pointedIds.value.length > 0))

const who = (id: string) => (isPlaceholderId(id) ? '?' : (m.dancersById.value.get(id)?.num ?? '?'))

// Said aloud by screen readers as each tap lands ("149 placed 3rd").
const announcement = ref('')
const spoken = (id: string) => (isPlaceholderId(id) ? 'Missed number' : who(id))

/** Save this dance's placings. Returns the change's id, for Undo. */
async function savePlan(p: Plan): Promise<number | null> {
  try {
    return await m.writeData(p.data, p.summary)
  } catch (e) {
    toast(friendlyError(e), { tone: 'error' })
    return null
  }
}
/** Save, then say what happened with an Undo. */
async function saveUndoable(p: Plan) {
  const change = await savePlan(p)
  // (What it did, without where: Undo's own words say which dance.)
  if (change) toast(p.summary.slice(0, -` in ${danceName.value}`.length), { action: { label: 'Undo', run: () => m.undoChange(change) } })
}

// A second tap on the same dancer within half a second is the same tap again,
// not "take them out". Any other dancer's tap goes straight through.
const firstTap = tapGuard(500)

// On wide screens, a tapped number card flies across into Placed. A copy
// flies, so taps carry on landing underneath it.
const split = useSplit()
const placedSection = ref<HTMLElement | null>(null)
async function fly(row: EventTarget | null | undefined, id: string) {
  const from = row instanceof HTMLElement ? row.querySelector<HTMLElement>('[data-tile]') : null
  if (!from || !split.value || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const start = from.getBoundingClientRect()
  await nextTick()
  const to = placedSection.value?.querySelector<HTMLElement>(`[data-tile="${CSS.escape(id)}"]`)
  const end = to?.getBoundingClientRect()
  if (!to || !end || end.bottom < 0 || end.top > innerHeight) return
  // Land where the row settles, not where its ease-in starts.
  const [, rise = '0'] = getComputedStyle(to.closest('li') ?? to).translate.split(' ')
  const card = from.cloneNode(true) as HTMLElement
  card.className += ' pointer-events-none fixed z-50 m-0 shadow-(--shadow-raised) transition-[translate] duration-(--dur-slow) ease-snappy'
  Object.assign(card.style, { left: `${start.left}px`, top: `${start.top}px`, width: `${start.width}px` })
  document.body.append(card)
  to.style.opacity = '0'
  card.getBoundingClientRect()
  card.style.translate = `${end.left - start.left}px ${end.top - parseFloat(rise) - start.top}px`
  const land = () => {
    card.remove()
    to.style.opacity = ''
  }
  card.addEventListener('transitionend', land, { once: true })
  setTimeout(land, 600)
}

/** Tap a dancer in the list: placed (or given a point), or taken back out. */
function tapDancer(id: string, e?: Event) {
  if (!canEdit.value || !firstTap(id)) return
  if (tab.value === 'points') point(id)
  else place(id, e)
}

/** Add a dancer to the end, or take them out if already there. */
function place(id: string, e?: Event) {
  tapHaptic()
  const r = planPlace(m.state.value, props.groupId, props.danceId, id)
  if (!r.added) {
    announcement.value = `${spoken(id)} taken out`
    void saveUndoable(r.plan)
    return
  }
  const at = placeAt(r.after.entries.length - 1, r.after)
  announcement.value = isCallbacks.value ? `${spoken(id)} called back` : at ? `${spoken(id)} placed ${at}${getOrdinalSuffix(at)}` : `${spoken(id)} placed`
  void savePlan(r.plan)
  void fly(e?.currentTarget, id)
}
/** A placed row tapped: take that dancer out. */
function remove(index: number, id: string) {
  if (!canEdit.value || !firstTap(id)) return
  // By who, not just where: the list may have changed under the tap.
  const r = planTakeOut(m.state.value, props.groupId, props.danceId, index, id)
  if (!r) return
  announcement.value = `${spoken(id)} taken out`
  void saveUndoable(r.plan)
}
function tie(index: number, on: boolean) {
  const r = planTie(m.state.value, props.groupId, props.danceId, index, on)
  if (r) void savePlan(r.plan)
}
function reorder(entries: Entry[], moved: string) {
  void saveUndoable(planReorderPlacings(m.state.value, props.groupId, props.danceId, entries, moved).plan)
}

function point(id: string) {
  tapHaptic()
  const r = planPoint(m.state.value, props.groupId, props.danceId, id)
  announcement.value = r.gave ? `${spoken(id)} given a point` : `Point taken from ${spoken(id)}`
  void m.writeData(r.data, r.summary).catch((e) => toast(friendlyError(e), { tone: 'error' }))
}

/** Tap "Missed number": a new "?" each time (but one per tap). */
function tapPlaceholder(e: Event) {
  if (!canEdit.value || !firstTap('?')) return
  const id = newPlaceholderId()
  if (tab.value === 'points') point(id)
  else place(id, e)
}

// --- Lowest place first: placings go in from the lowest place up to 1st, as
// a championship announces them. Switching it on
// first asks how many places; it reads on once that's saved.
const PLACES = [3, 4, 5, 6, 7, 8]
// Why the higher numbers are greyed out, when they are.
const placesNote = computed(() => {
  const n = candidates.value.length
  if (n >= PLACES.at(-1)!) return ''
  return n === 1 ? ' There’s 1 dancer.' : ` There are ${n || 'no'} dancers.`
})
const championship = computed(() => !!placings.value.reverseFrom)
// Changing it renumbers anyone already placed, so then it checks first.
async function renumberOk(n: number | null) {
  const p = parsePlacings(rawNow())
  const count = p.entries.length
  if (!count) return true
  const first = placeAt(0, { ...p, reverseFrom: n })
  return confirm({
    title: `Renumber ${count === 1 ? 'the dancer' : `the ${count} dancers`} already placed?`,
    message: first ? `The first one entered (${who(p.entries[0].id)}) becomes ${first}${getOrdinalSuffix(first)}.` : undefined,
    confirmLabel: 'Renumber',
  })
}
async function toggleChampionship() {
  if (!championship.value) {
    pickingReverse.value = !pickingReverse.value
    return
  }
  pickingReverse.value = false
  if (!(await renumberOk(null))) return
  saveReverse(null)
}
async function pickReverse(n: number) {
  selectionHaptic()
  pickingReverse.value = false
  if (n === placings.value.reverseFrom || !(await renumberOk(n))) return
  saveReverse(n)
}
// With nobody placed yet the switch is its own undo, so nothing pops up over the dancers; a renumbering gets an Undo.
function saveReverse(n: number | null) {
  const plan = planReverse(m.state.value, props.groupId, props.danceId, n).plan
  void (parsePlacings(rawNow()).entries.length ? saveUndoable(plan) : savePlan(plan))
}

// --- No results / no callbacks
function setNone(on: boolean) {
  void savePlan(planNoResults(m.state.value, props.groupId, props.danceId, on))
}
// From a dance waiting on callbacks: there wasn't a callback round, so mark
// the callbacks "none" (as their own switch does) and carry on here.
async function markNoCallbackRound() {
  try {
    const label = 'No callback round'
    const p = planNoCallbackRound(m.state.value, props.groupId)
    const change = await m.writeData(p.data, p.summary)
    if (change) toast(label, { action: { label: 'Undo', run: () => m.undoChange(change) } })
  } catch (e) {
    toast(friendlyError(e), { tone: 'error' })
  }
}

// --- Choosing who a "?" was (optional: the "?" can also just be taken out)
const fixing = ref<string | null>(null)
const fixQuery = ref('')
const fixChoices = computed(() => {
  const q = fixQuery.value.trim().toLowerCase()
  // Not someone already placed, or given a point (they can't be both).
  return candidates.value.filter((d) => !placedIndex.value.has(d.id) && !pointed.value.has(d.id) && (!q || d.num.startsWith(q) || `${d.label} ${entryLine(d)}`.toLowerCase().includes(q)))
})
function openFix(index: number) {
  fixQuery.value = ''
  fixing.value = placings.value.entries[index]?.id ?? null
}
function chooseFix(dancerId: string) {
  const id = fixing.value
  fixing.value = null
  // By id, not position: the list may have changed on another device since.
  const r = id ? planReplacePlaceholder(m.state.value, props.groupId, props.danceId, id, dancerId) : null
  if (r) void saveUndoable(r.plan)
}

// A dancer who can't be tapped here: given a point (on Placings), or placed
// (on Points). Placed dancers show their place on the row instead of fading.
const rowBlocked = (id: string) => (tab.value === 'placings' ? pointed.value.has(id) : placedIndex.value.has(id))
const rowDisabled = (id: string) => !canEdit.value || rowBlocked(id)
const placeOf = (id: string) => {
  const i = placedIndex.value.get(id)
  return i == null ? null : { place: placeAt(i, placings.value), tied: isTied(i, placings.value) }
}
const singleOverall = computed(() => isOverall.value && placings.value.entries.length === 1)

// What to do here, in a sentence.
const instruction = computed(() => {
  if (tab.value === 'points') return 'Tap each dancer who got a championship point. Tap again to take it away.'
  if (isCallbacks.value) return 'Tap each dancer called back. Tap again to take them out.'
  const from = placings.value.reverseFrom
  return from
    ? `Tap dancers from ${from}${getOrdinalSuffix(from)} place up to 1st, in the order they’re announced.`
    : 'Tap dancers in the order they placed, starting with 1st. Tap again to take one out.'
})

// This age group's callbacks, dances and Overall (a trophy event's
// callbacks and placings), with where each stands.
const rows = computed(() => {
  const list = trophyEvent.value ? trophyEventRows(trophyEvent.value, m.dancesById.value.get(trophyEvent.value.danceId ?? '')?.label) : group.value ? resultRows(group.value, m.groupDances(props.groupId)) : []
  return list.map((r) => {
    const raw = m.results.value[props.groupId]?.[r.id]
    return { ...r, state: danceState(raw), fix: needsFixing(raw, m.points.value[props.groupId]?.[r.id]?.combined) }
  })
})

// Where to carry straight on: this age group's next dance, then the next
// age group in the running order (or list order with no schedule).
const turns = computed(() => scheduleTurns(m.schedule.value, m.platforms.value))
/** Where a trophy event's entry starts: callbacks when it's danced, else its placings. */
const firstStep = (a: Parameters<typeof trophyEventRows>[0]) => trophyEventRows(a)[0].id
const next = computed(() => {
  // A trophy event carries on through its own steps, then to the next one.
  if (trophyEvent.value) {
    const i = rows.value.findIndex((r) => r.id === props.danceId)
    const here = rows.value[i + 1]
    if (here) return { groupId: props.groupId, danceId: here.id, label: `${trophyEvent.value.label} · ${here.label}` }
    const list = m.trophyEvents.value
    const after = list[list.findIndex((a) => a.id === props.groupId) + 1]
    return after ? { groupId: after.id, danceId: firstStep(after), label: after.label } : null
  }
  const g = group.value
  if (!g) return null
  const i = rows.value.findIndex((d) => d.id === props.danceId)
  if (i < 0) return null
  const here = rows.value[i + 1]
  if (here) return { groupId: g.id, danceId: here.id, label: here.label }
  const ids = resultsOrder(
    m.groups.value.filter((x) => x.id === g.id || m.groupDancers(x.id).length).map((x) => x.id),
    turns.value,
  )
  const after = m.groupsById.value.get(ids[ids.indexOf(g.id) + 1] ?? '')
  if (after) return { groupId: after.id, danceId: CALLBACKS, label: `${after.label} · Callbacks` }
  // After the last age group, the first trophy event.
  const first = m.trophyEvents.value[0]
  return first ? { groupId: first.id, danceId: firstStep(first), label: first.label } : null
})

// --- Tablets and laptops (md to xl): the list folds away (see Results), so
// the header picks the age group and its dance.
const live = computed(() =>
  competitionPhase(m.competition.value?.date, m.schedule.value) === 'today'
    ? dancingNow(turns.value, m.results.value, new Set(m.trophyEvents.value.map((a) => a.id)))
    : new Set<string>(),
)
/** Another age group: where its results left off (callbacks to start). */
function pickGroup(id: string) {
  const te = m.trophyEventsById.value.get(id)
  if (te) {
    const first = trophyEventRows(te).find((r) => danceState(m.results.value[id]?.[r.id]) === 'todo')
    void router.replace({ name: 'manage.results', params: { competitionId: m.competitionId.value, groupId: id, danceId: first?.id ?? OVERALL } })
    return
  }
  const first = resultRows(m.groupsById.value.get(id) ?? {}, m.groupDances(id)).find((r) => danceState(m.results.value[id]?.[r.id]) === 'todo')
  void router.replace({ name: 'manage.results', params: { competitionId: m.competitionId.value, groupId: id, danceId: first?.id ?? CALLBACKS } })
}
const pickers = useMediaQuery('(min-width: 768px) and (max-width: 1279.98px)')

// --- Phones: the placed order would be a long scroll away, under the list,
// so it sits in a strip at the bottom (with Next) and opens as a sheet.
const [DefinePlaced, ReusePlaced] = createReusableTemplate()
const strip = computed(() => !split.value && tab.value === 'placings')
const placedOpen = ref(false)
watch(strip, (on) => !on && (placedOpen.value = false))
const placedHeading = computed(() => (isCallbacks.value ? `Called back · ${placings.value.entries.length}` : 'Placed'))
// The strip just counts, and says what a tap does; the rows show who's where.
const stripLabel = computed(() => {
  const n = placings.value.entries.length
  if (n) return isCallbacks.value ? `${n} called back` : `${n} placed`
  if (markedNone.value) return noneLabel.value
  return isCallbacks.value ? 'Nobody called back yet' : 'Nobody placed yet'
})
// Toasts rise above the strip.
const root = document.documentElement.style
watchEffect(() => root.setProperty('--toast-lift', strip.value ? '4.5rem' : '0px'))
onBeforeUnmount(() => root.removeProperty('--toast-lift'))
// Keep the open dance's pill in view.
const pills = ref<HTMLElement | null>(null)
const showCurrent = () => nextTick(() => pills.value?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
onMounted(showCurrent)
watch(() => props.danceId, showCurrent)
</script>

<template>
  <DefinePlaced>
    <!-- Kept while empty, so the first placing lands like the rest -->
    <PlacedList
      :key="danceId"
      :placings="placings"
      :dancers-by-id="m.dancersById.value"
      :kind="kind"
      :by-group="isTrophyEvent"
      @remove="remove"
      @tie="tie"
      @reorder="reorder"
      @fix="openFix"
    />
    <template v-if="!placings.entries.length">
      <EmptyState
        size="inline"
        :icon="ListOrdered"
        :title="isCallbacks ? 'Callbacks' : 'Order dancers'"
        :description="
          isCallbacks
            ? 'Select the dancers called back'
            : placings.reverseFrom
              ? `Select dancers from ${placings.reverseFrom}${getOrdinalSuffix(placings.reverseFrom)} place`
              : 'Select dancers in the order placed'
        "
      />
      <div class="flex min-h-14 items-center border-t px-4">
        <label class="flex min-h-11 items-center gap-3 font-medium">
          <Switch :model-value="markedNone" :disabled="!canEdit" @update:model-value="setNone" />
          {{ noneLabel }}
        </label>
      </div>
    </template>
    <p v-if="singleOverall" class="text-muted-foreground flex items-center gap-1.5 px-4 py-3 text-sm"><Trophy class="size-4" /> {{ isTrophyEvent ? 'Winner' : 'Overall winner' }}</p>
  </DefinePlaced>

  <div v-if="subject" :class="['flex flex-col md:h-full', strip && 'pb-[calc(var(--notice-bottom)+4.5rem)]']">
    <header class="flex flex-col gap-3 border-b px-4 pt-4 pb-3">
      <div :class="['min-w-0', pickers && 'sr-only']">
        <h1 class="text-title truncate">{{ heading }}</h1>
        <p class="text-muted-foreground text-callout truncate">{{ subheading }}</p>
      </div>
      <div v-if="!isCallbacks && offersPoints || pickers" class="flex flex-wrap items-center gap-x-4 gap-y-3">
        <label v-if="pickers" class="relative max-w-full min-w-0">
          <span class="sr-only">{{ m.trophyEvents.value.length ? 'Age group or trophy event' : 'Age group' }}</span>
          <select
            :value="groupId"
            class="surface press h-11 max-w-full appearance-none truncate rounded-full pr-10 pl-4 text-base font-semibold"
            @change="pickGroup(($event.target as HTMLSelectElement).value)"
          >
            <option v-for="g in m.groups.value" :key="g.id" :value="g.id">{{ g.label }}{{ live.has(g.id) ? ' · dancing now' : '' }}</option>
            <optgroup v-if="m.trophyEvents.value.length" label="Trophy events">
              <option v-for="a in m.trophyEvents.value" :key="a.id" :value="a.id">{{ a.label }}</option>
            </optgroup>
          </select>
          <ChevronDown class="text-muted-foreground pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2" aria-hidden="true" />
        </label>
        <!-- Placings / Points -->
        <div v-if="!isCallbacks && offersPoints" :class="['flex max-w-sm min-w-[min(16rem,100%)] flex-1 items-center gap-2', pickers && 'ml-auto']">
          <Segmented v-model="tab" :options="TABS" label="Placings or points" class="flex-1" />
          <HelpTip label="About championship points">
            Championship points mark dancers who were placed by at least one judge, but whose combined score didn’t give them a place.
          </HelpTip>
        </div>
      </div>
      <nav v-if="pickers && (!isTrophyEvent || rows.length > 1)" ref="pills" aria-label="Dances" class="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
        <RouterLink
          v-for="r in rows"
          :key="r.id"
          :to="{ name: 'manage.results', params: { competitionId: m.competitionId.value, groupId, danceId: r.id } }"
          replace
          :aria-current="r.id === danceId ? 'page' : undefined"
          :aria-label="`${r.label}, ${stateLabel(r.state, r.fix)}`"
          :class="[
            'press text-callout inline-flex h-11 shrink-0 items-center gap-2 rounded-full pr-4 pl-3 font-semibold whitespace-nowrap',
            r.id === danceId ? 'bg-primary-fill text-primary-foreground' : 'surface',
          ]"
        >
          <ResultStatus :state="r.state" :fix="r.fix" :plain="r.id === danceId" />
          {{ r.label }}
        </RouterLink>
      </nav>
      <div v-if="group && isChampionshipName(group.category?.name, group.name)" class="flex min-h-11 items-center gap-2">
        <label class="flex min-h-11 items-center gap-3 font-medium">
          <Switch :model-value="!!group.notChampionship" :disabled="!canEdit" @update:model-value="setNotChampionship" />
          Not run as a championship
        </label>
        <HelpTip label="About not running as a championship">
          Switch it on when too few dancers turned up for a championship, so it ran as a regular competition. Its results say so.
        </HelpTip>
      </div>
    </header>

    <div class="md:grid md:min-h-0 md:flex-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
      <!-- Dancers to tap -->
      <section class="flex min-w-0 flex-col md:min-h-0 md:border-r">
        <div class="md:min-h-0 md:flex-1 md:overflow-y-auto">
          <!-- No signal: nothing here can be saved, so say so over the list
               rather than let taps quietly do nothing. -->
          <div class="sticky top-(--chrome-top) z-10 md:top-0" role="status">
            <p v-if="!canEdit" class="bg-foreground text-background mx-3 mt-3 flex items-center gap-3 rounded-2xl px-4 py-3 shadow-(--shadow-raised)">
              <CloudOff class="size-5 shrink-0" aria-hidden="true" />
              <span><strong class="font-semibold">No signal.</strong> Results can’t be saved until it’s back.</span>
            </p>
            <!-- Signal, but nothing getting through: the ticks look saved and aren't. -->
            <p v-else-if="saveState.stalled" class="bg-foreground text-background mx-3 mt-3 flex items-center gap-3 rounded-2xl px-4 py-3 shadow-(--shadow-raised)">
              <CircleAlert class="size-5 shrink-0" aria-hidden="true" />
              <span><strong class="font-semibold">Not saved yet.</strong> The signal has stalled. Keep this page open until it’s back.</span>
            </p>
          </div>
          <div
            v-if="candidates.length"
            :aria-disabled="!canEdit || undefined"
            :class="['transition-[opacity,filter] duration-(--dur-base) ease-standard', !canEdit && 'opacity-50 grayscale']"
          >
            <p class="text-muted-foreground px-4 pt-3 pb-2 text-sm">{{ instruction }}</p>
            <p v-if="noCallbackRound && !isCallbacks && tab === 'placings' && (!trophyEvent || isDanced(trophyEvent))" class="text-muted-foreground px-4 pb-2 text-sm">
              {{ isTrophyEvent ? 'No callbacks: everyone it’s open to can place.' : 'No callbacks: everyone in the age group can place.' }}
            </p>
            <!-- Said here too: Next would skip straight past them. -->
            <p v-if="group && !m.groupDances(groupId).length" class="text-muted-foreground px-4 pb-2 text-sm">
              This age group has no dances yet.
              <RouterLink :to="{ name: 'manage.groups', params: { competitionId: m.competitionId.value, itemId: groupId } }" class="text-primary font-semibold">Choose dances</RouterLink>
            </p>
            <p v-if="placings.reverseFrom && tab === 'placings'" class="bg-blue-paper text-primary px-4 py-2.5 text-sm font-semibold">
              Entering from {{ placings.reverseFrom }}{{ getOrdinalSuffix(placings.reverseFrom) }} place
            </p>
            <ul class="rows-engraved [--inset:4.75rem] [--inset-end:1rem]">
              <li v-for="d in candidates" :key="d.id">
                <button
                  type="button"
                  :disabled="rowDisabled(d.id)"
                  :aria-pressed="tab === 'placings' ? placedIndex.has(d.id) : pointed.has(d.id)"
                  :class="['press-row focus-inset flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left', rowBlocked(d.id) && 'off-row']"
                  @click="tapDancer(d.id, $event)"
                >
                  <NumberTile :num="d.num" data-tile />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-base font-semibold">{{ d.label }}</span>
                    <OffReason v-if="rowBlocked(d.id)">{{ tab === 'placings' ? 'Has a championship point' : 'Already placed' }}</OffReason>
                    <!-- A trophy event mixes age groups: say which. -->
                    <span v-else-if="isTrophyEvent ? d.group : entryLine(d)" class="text-muted-foreground block truncate text-sm">{{ isTrophyEvent ? d.group?.label : entryLine(d) }}</span>
                  </span>
                  <template v-if="placeOf(d.id)">
                    <CircleCheck v-if="isCallbacks" class="text-primary size-6 shrink-0" aria-label="Called back" />
                    <Medal v-else :place="placeOf(d.id)!.place" :tied="placeOf(d.id)!.tied" size="sm" />
                  </template>
                  <Diamond v-else-if="pointed.has(d.id)" class="text-primary size-5 shrink-0 fill-current" />
                  <Diamond v-else-if="tab === 'points'" class="text-muted-foreground size-5 shrink-0" />
                </button>
              </li>
              <li>
                <button
                  type="button"
                  :disabled="!canEdit"
                  class="press-row focus-inset flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left"
                  @click="tapPlaceholder"
                >
                  <NumberTile unknown data-tile />
                  <span class="min-w-0 flex-1 truncate text-base font-semibold">Missed number</span>
                </button>
              </li>
            </ul>
          </div>

          <EmptyState
            v-else-if="callbacksFirst && groupDancers.length"
            size="inline"
            :icon="ListOrdered"
            title="Enter the callbacks first"
            description="Only dancers called back can place. If there wasn’t a callback round, everyone can."
          >
            <Button
              variant="primary"
              replace
              :to="{ name: 'manage.results', params: { competitionId: m.competitionId.value, groupId, danceId: CALLBACKS } }"
            >
              Enter callbacks
            </Button>
            <Button :disabled="!canEdit" @click="markNoCallbackRound">No callback round</Button>
          </EmptyState>
          <EmptyState
            v-else-if="trophyEvent"
            size="inline"
            :icon="Search"
            title="No dancers found"
            description="Choose the age groups whose dancers can win it."
          >
            <RouterLink
              :to="{ name: 'manage.trophyEvents', params: { competitionId: m.competitionId.value, itemId: groupId } }"
              class="text-primary text-base font-semibold"
              >Choose age groups ›</RouterLink
            >
          </EmptyState>
          <EmptyState v-else size="inline" :icon="Search" title="No dancers found" description="Add dancers to this age group first.">
            <RouterLink :to="{ name: 'manage.dancers', params: { competitionId: m.competitionId.value } }" class="text-primary text-base font-semibold">Add dancers ›</RouterLink>
          </EmptyState>
        </div>

        <!-- Lowest place first (dances only) -->
        <div v-if="(isDance || (isTrophyEvent && !isCallbacks)) && tab === 'placings'" class="border-t px-4 py-2">
          <div class="flex min-h-12 flex-wrap items-center gap-x-2">
            <label class="flex min-h-11 items-center gap-3 font-medium">
              <Switch :model-value="championship" :disabled="!canEdit" @update:model-value="toggleChampionship" />
              Lowest place first
            </label>
            <HelpTip label="About lowest place first">
              For placings announced from the lowest place up to 1st, as at a championship (e.g. 6th, 5th, …, 1st). In the old app, this switch was called Championship.
            </HelpTip>
            <Button
              v-if="placings.reverseFrom"
              variant="tonal"
              class="ml-auto"
              :aria-expanded="pickingReverse"
              :disabled="!canEdit"
              @click="pickingReverse = !pickingReverse"
            >
              From {{ placings.reverseFrom }}{{ getOrdinalSuffix(placings.reverseFrom) }}
            </Button>
          </div>
          <Transition
            enter-from-class="-translate-y-1 opacity-0"
            enter-active-class="transition duration-(--dur-base) ease-standard motion-reduce:transition-none"
            leave-active-class="transition duration-(--dur-quick) ease-exit motion-reduce:transition-none"
            leave-to-class="opacity-0"
          >
            <div v-if="pickingReverse" class="pt-1 pb-2">
              <p :id="`${uid}-places`" class="text-muted-foreground pb-2 text-sm">How many places?{{ placesNote }}</p>
              <div role="group" :aria-labelledby="`${uid}-places`" class="grid max-w-80 grid-cols-6 gap-1.5">
                <button
                  v-for="n in PLACES"
                  :key="n"
                  type="button"
                  :aria-pressed="n === placings.reverseFrom"
                  :disabled="!canEdit || n > candidates.length"
                  :class="[
                    'press h-11 rounded-full text-base font-extrabold tabular-nums disabled:opacity-(--disabled-opacity)',
                    n === placings.reverseFrom ? 'bg-primary-fill text-primary-foreground' : 'surface',
                  ]"
                  @click="pickReverse(n)"
                >
                  {{ n }}
                </button>
              </div>
            </div>
          </Transition>
        </div>

        <!-- The judges' sheet (dances and overall) -->
        <SheetField
          v-if="!isCallbacks && !isTrophyEvent && tab === 'placings'"
          :key="`${groupId}/${danceId}`"
          :group-id="groupId"
          :dance-id="danceId"
          :title="danceName"
          :subtitle="group?.label"
        />
      </section>

      <!-- The placed order (on phones, in the strip's sheet) -->
      <section v-if="!strip" ref="placedSection" class="min-w-0 max-md:mt-4 md:overflow-y-auto">
        <template v-if="tab === 'placings'">
          <h2 class="text-muted-foreground flex items-center gap-1.5 px-4 pt-3 pb-2 text-sm font-semibold">
            {{ placedHeading }}
            <HelpTip v-if="!isCallbacks" label="How the placed list works">
              Drag the handle to change the order. Switch on Tie when a dancer shares the place of the dancer above. Tap a dancer to take them out.
            </HelpTip>
          </h2>
          <ReusePlaced />
        </template>

        <template v-else>
          <h2 class="text-muted-foreground px-4 pt-3 pb-2 text-sm font-semibold">Championship points</h2>
          <ul v-if="pointedIds.length" class="rows-engraved [--inset:4.75rem] [--inset-end:1rem]">
            <li v-for="id in pointedIds" :key="id">
              <button
                type="button"
                :disabled="!canEdit"
                :aria-label="`Take the point from ${who(id)}`"
                class="press-row focus-inset flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left"
                @click="tapDancer(id)"
              >
                <NumberTile :num="who(id)" :unknown="isPlaceholderId(id)" />
                <span class="min-w-0 flex-1 truncate text-base font-semibold">{{ m.dancersById.value.get(id)?.label ?? (isPlaceholderId(id) ? 'Missed number' : 'Deleted dancer') }}</span>
                <Diamond class="text-primary size-5 shrink-0 fill-current" />
              </button>
            </li>
          </ul>
          <EmptyState v-else size="inline" :icon="Diamond" title="Championship points" description="Select dancers who didn’t quite place" />
        </template>

        <!-- Carry on to the next dance without going back to the list -->
        <div v-if="next && (placings.entries.length || markedNone)" class="border-t p-4">
          <Button
            variant="primary"
            size="lg"
            block
            replace
            :to="{ name: 'manage.results', params: { competitionId: m.competitionId.value, groupId: next.groupId, danceId: next.danceId } }"
          >
            <span class="min-w-0 truncate">Next: {{ next.label }}</span>
            <ChevronRight />
          </Button>
        </div>
      </section>
    </div>
  </div>

  <!-- Phones: the placed order at a glance, and Next -->
  <div v-if="subject && strip" class="fixed inset-x-chrome-3 bottom-(--notice-bottom) z-40">
    <div class="glass flex items-center gap-1 rounded-full p-1.5">
      <button
        type="button"
        aria-haspopup="dialog"
        :aria-label="`${isCallbacks ? 'Called back' : 'Placed'}: ${placings.entries.length || 'none yet'}, review`"
        class="press flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full pr-2 pl-3 text-left"
        @click="placedOpen = true"
      >
        <span class="min-w-0 flex-1 truncate">
          <span class="font-semibold">{{ stripLabel }}</span>
          <span v-if="placings.entries.length" class="text-muted-foreground"> · Review</span>
        </span>
        <ChevronUp class="text-muted-foreground size-5 shrink-0" aria-hidden="true" />
      </button>
      <Button
        v-if="next && (placings.entries.length || markedNone)"
        variant="primary"
        replace
        :aria-label="`Next: ${next.label}`"
        :to="{ name: 'manage.results', params: { competitionId: m.competitionId.value, groupId: next.groupId, danceId: next.danceId } }"
      >
        Next <ChevronRight />
      </Button>
    </div>
  </div>
  <Dialog v-if="subject && strip" :open="placedOpen" variant="sheet" size="md" @close="placedOpen = false">
    <template #header>
      <div class="flex items-center gap-2">
        <h2 class="text-title">{{ placedHeading }}</h2>
        <HelpTip v-if="!isCallbacks" label="How the placed list works">
          Drag the handle to change the order. Switch on Tie when a dancer shares the place of the dancer above. Tap a dancer to take them out.
        </HelpTip>
      </div>
    </template>
    <div class="pb-[calc(var(--safe-bottom)+1rem)]">
      <ReusePlaced />
    </div>
  </Dialog>

  <!-- Choose who a "?" was -->
  <Dialog :open="fixing != null" variant="sheet" size="md" @close="fixing = null">
    <template #header>
      <h2 class="text-title">Who was it?</h2>
      <p class="text-muted-foreground text-sm">Replaces the “?” in the same place.</p>
    </template>
    <div class="space-y-2 p-4">
      <label class="field flex h-11 items-center gap-2 rounded-full px-3.5">
        <Search class="text-muted-foreground size-4 shrink-0" />
        <span class="sr-only">Find a dancer</span>
        <input v-model="fixQuery" type="search" placeholder="Find by number or name" class="min-w-0 flex-1 bg-transparent text-base outline-none" />
        <button v-if="fixQuery" type="button" aria-label="Clear search" class="press text-muted-foreground -mr-1 flex size-7 items-center justify-center rounded-full" @click="fixQuery = ''">
          <X class="size-4" />
        </button>
      </label>
    </div>
    <ul class="divide-y pb-[var(--safe-bottom)]">
      <li v-for="d in fixChoices" :key="d.id">
        <button type="button" class="press-row focus-inset flex min-h-14 w-full items-center gap-3 px-4 text-left" @click="chooseFix(d.id)">
          <NumberTile :num="d.num" />
          <span class="min-w-0 flex-1 truncate text-base font-semibold">{{ d.label }}</span>
        </button>
      </li>
      <li v-if="!fixChoices.length" class="text-muted-foreground px-4 py-6 text-center">Everyone is already placed.</li>
    </ul>
  </Dialog>

  <p class="sr-only" aria-live="polite">{{ announcement }}</p>
</template>
