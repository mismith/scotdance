<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { ChevronRight, CircleSlash, Hourglass } from '@lucide/vue'
import Avatar from '@/components/Avatar.vue'
import Medal from '@/components/Medal.vue'
import NumberCard from '@/components/NumberCard.vue'
import DanceStatusChip from '@/components/DanceStatusChip.vue'
import { ensemble, teamMembers } from '@/lib/entries'
import { getOrdinalSuffix } from '@/lib/results'
import { platformLabel } from '@/lib/schedule'
import type { DancerDay, DanceStatus } from '@/lib/dancerDay'
import { successHaptic } from '@/lib/haptics'

// One followed dancer at one competition, led by the number card they wear
// there. Frameless, like their row in a list: a stripe of their colour (or
// tartan) down the edge, fading across the block. Placings pin on beside the
// number as ribbons as they're posted; under them, one line of what the
// schedule says about the next dance, when it says anything. A dancer
// entered in more than one age group (Premier plus a Broadsword event) is one
// card under one number, and so are their teams' entries (ADR 0012), each
// named for its team. The card opens the dancer's page, which lists every
// dance. `bare` is just the day's dances, one row each, for that page, which
// has its own header: a frameless list, one block per age group.
const props = withDefaults(
  defineProps<{
    days: DancerDay[]
    competitionId: string
    color?: string | null
    /** Shown under the name on Home, where several competitions mix. */
    competitionName?: string | null
    /** The person's name, when their first entry here may be a team's. */
    name?: string | null
    /** `${dancerId}:${danceId}` of a placing that just arrived. */
    fresh?: string | null
    /** lg: the dancer's own page, where it's the main thing. */
    size?: 'md' | 'lg'
    /** Just the dances, under a page that has its own header. */
    bare?: boolean
    /** Use their avatar for past competitions outside competition records. */
    showNumber?: boolean
  }>(),
  { color: null, competitionName: null, name: null, fresh: null, size: 'md', bare: false, showNumber: true },
)

// Entries with nothing scheduled are dropped when another entry has dances.
const shown = computed(() => {
  const withDances = props.days.filter((d) => d.dances.length)
  return withDances.length ? withDances : props.days.slice(0, 1)
})
const day = computed(() => shown.value[0])
const multi = computed(() => shown.value.length > 1)
const lg = computed(() => props.size === 'lg')

// An entry by its age group; a team's, by the team too ("Celtic Sisters · Duet").
const label = (d: DancerDay) =>
  d.dancer.team ? [d.dancer.fullName, d.group?.fullName].filter(Boolean).join(' · ') : (d.group?.fullName ?? '')
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const sub = computed(() => {
  if (!multi.value) return label(day.value)
  const teams = shown.value.filter((d) => d.dancer.team)
  const own = shown.value.length - teams.length
  // Never "team" (Murray): one is named by its size ("1 duet"), several are "2 choreographies".
  const theirs = teams.length === 1 ? `1 ${ensemble(teamMembers(teams[0]!.dancer).length)}` : teams.length && `${teams.length} choreographies`
  return [own && plural(own, 'age group', 'age groups'), theirs].filter(Boolean).join(' and ')
})

// Their own entries, and their teams' (ADR 0012). A team's number isn't one
// they wear as theirs, and its placings and Overall are the team's: each
// is named for its team, never pinned on as the dancer's own.
const own = computed(() => shown.value.filter((d) => !d.dancer.team))
const competitionDancer = computed(() => own.value[0] ?? null)

// What's pinned on so far: callbacks, a ribbon per placing (Overall last, as a trophy),
// championship points, and what's still to come in.
const dances = computed(() => shown.value.flatMap((d) => d.dances.map((s) => ({ d, s }))))
const ownDances = computed(() => dances.value.filter(({ d }) => !d.dancer.team))
const isWon = (s: DanceStatus | null | undefined) => s?.state === 'placed' && s.place != null
const won = computed(() => ownDances.value.filter(({ s }) => isWon(s)))
const overall = computed(() => own.value.map((d) => ({ d, s: d.overall })).find(({ s }) => isWon(s)) ?? null)
// Trophy events they placed in (a cup each, after Overall); one entry per trophy event
// when two of a person's age groups can both win it.
const wonTrophyEvents = computed(() => {
  const seen = new Set<string>()
  return own.value
    .flatMap((d) => d.trophyEvents.map((s) => ({ d, s })))
    .filter(({ s }) => isWon(s) && !seen.has(s.dance.id) && !!seen.add(s.dance.id))
})
const points = computed(() => ownDances.value.filter(({ s }) => s.state === 'unplaced' && s.pointed).length)
const notPlaced = computed(() => ownDances.value.filter(({ s }) => (s.state === 'unplaced' && !s.pointed) || s.state === 'no-placings').length)
// Each team that's placed: its rosettes beside its name.
const teamWins = computed(() =>
  shown.value
    .filter((d) => d.dancer.team)
    .map((d) => ({ d, placings: [...d.dances.filter(isWon).map((s) => ({ s, id: s.dance.id, dance: s.dance.fullName || s.dance.name })), ...(isWon(d.overall) ? [{ s: d.overall!, id: 'overall', dance: 'Overall' }] : [])] }))
    .filter((t) => t.placings.length),
)
// A trophy event danced on its own is on the schedule like a dance.
const dancedTrophyEvents = computed(() => shown.value.flatMap((d) => d.trophyEvents.filter((s) => s.danced).map((s) => ({ d, s }))))
const upcoming = computed(() => {
  const list = [...dances.value, ...dancedTrophyEvents.value].filter(({ s }) => s.state === 'upcoming')
  return dancedTrophyEvents.value.length ? list.sort((a, b) => (a.s.slot?.seq ?? Infinity) - (b.s.slot?.seq ?? Infinity)) : list
})
// Danced, results not posted yet; or every dance in and Overall still to come.
const waiting = computed(
  () =>
    [...dances.value, ...dancedTrophyEvents.value].some(({ s }) => s.state === 'waiting') ||
    (!upcoming.value.length && shown.value.some((d) => d.overall?.state === 'later' && d.resultsIn > 0)),
)
// Placings, Overall or championship points: the ribbons say it.
const placed = computed(() => won.value.length > 0 || !!overall.value || wonTrophyEvents.value.length > 0 || points.value > 0)
// Callbacks while they're the news: "Called back" until placings come in;
// "Not called back" (which says not placed too) unless they placed.
const calledBack = computed(() => (multi.value || placed.value ? null : day.value.calledBack))
// Not placed anywhere, said only where there were no callbacks to say it.
const unplaced = computed(() => !placed.value && notPlaced.value > 0 && calledBack.value == null)
const settled = computed(() => !upcoming.value.length && !waiting.value && dances.value.length > 0)
const pinned = computed(
  () => calledBack.value != null || placed.value || unplaced.value || waiting.value || (settled.value && day.value.phase === 'today'),
)

// A placing just landed here: the block catches the light once, with a tap.
const sweeping = ref(false)
watch(
  () => props.fresh,
  (key) => {
    if (!key || !shown.value.some((d) => key.startsWith(`${d.dancer.id}:`))) return
    sweeping.value = false
    requestAnimationFrame(() => (sweeping.value = true))
    successHaptic()
  },
)

const ordinal = (n: number) => `${n}${getOrdinalSuffix(n)}`
// The next dance still to come, in the schedule's own facts: which day
// (before the competition), where, from when (its event's or session's start,
// since the dances in it share that start), and their place in the draw. One
// line, and none at all when the competition entered no schedule, as most
// don't. Never a guess at what's on now.
const nextFacts = computed(() => {
  for (const { d, s } of upcoming.value) {
    const time = s.slot?.eventTime ?? s.slot?.blockTime
    const bits = [
      d.phase === 'before' ? s.slot?.dayName : null,
      platformLabel(s.slot?.platformName),
      time ? `from ${time}` : s.slot?.blockName,
      s.drawPos ? `${ordinal(s.drawPos)} to dance` : null,
    ].filter(Boolean)
    if (bits.length) return bits.join(' · ')
  }
  return null
})

// The bare rows' details: the session with its time, and the draw.
function detail(s: DanceStatus): string[] {
  if (s.state !== 'upcoming') return []
  const session = [s.slot?.blockName, s.slot?.eventTime ?? s.slot?.blockTime].filter(Boolean).join(', ')
  return [session, s.drawPos ? `${ordinal(s.drawPos)} to dance` : ''].filter(Boolean)
}

const groupRoute = (d: DancerDay, danceId?: string) => ({
  name: 'competition.group',
  params: { competitionId: props.competitionId, groupId: d.group?.id ?? '' },
  hash: danceId ? `#dance-${danceId}` : undefined,
})

const ROW = 'relative flex items-center justify-between gap-3'
const rowSize = computed(() => (lg.value ? 'min-h-14 px-4 py-2.5' : 'min-h-12 px-4 py-2'))
</script>

<template>
  <article
    :class="[
      '@container overflow-hidden',
      bare ? 'rows-engraved -mx-4 [--inset:1rem] [--inset-end:1rem]' : 'relative isolate',
      sweeping && 'card-sweep',
    ]"
    @animationend="(e: AnimationEvent) => e.animationName === 'card-sweep' && (sweeping = false)"
  >
    <span v-if="color && !bare" class="dancer-sash [--sash-width:78%]" :style="{ '--dc': color }" aria-hidden="true" />
    <template v-if="!bare">
      <!-- The number, the name, and the placings pinned on: beside the name when
           the card has room, under it on a phone. -->
      <RouterLink
        :to="{ name: 'competition.dancer', params: { competitionId, dancerId: day.dancer.id } }"
        class="press-row focus-inset grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-3 p-4 @min-[34rem]:grid-cols-[auto_minmax(0,1fr)_auto_auto]"
      >
        <NumberCard v-if="showNumber && competitionDancer" :number="competitionDancer.dancer.number" :color="color" size="md" />
        <span v-else class="flex w-[5.5rem] justify-center"><Avatar :name="name || day.dancer.fullName" :color="color" size="lg" /></span>
        <span class="min-w-0">
          <span class="block text-[1.25rem] leading-tight font-bold tracking-[-0.01em] break-words">{{ name || day.dancer.fullName }}</span>
          <span v-if="sub" class="text-muted-foreground text-callout block">{{ sub }}</span>
          <span v-if="competitionName" class="text-muted-foreground text-callout block truncate">{{ competitionName }}</span>
        </span>
        <ChevronRight class="text-muted-foreground col-start-3 row-start-1 size-5 shrink-0 @min-[34rem]:col-start-4" />
        <!-- Pinned on as they're posted. Each ribbon names its dance aloud;
             the dancer's page lists them. -->
        <span
          v-if="pinned"
          class="col-span-3 flex flex-wrap items-center gap-x-1 gap-y-2 @min-[34rem]:col-span-1 @min-[34rem]:col-start-3 @min-[34rem]:row-start-1 @min-[34rem]:justify-end"
        >
          <span
            v-if="calledBack != null"
            :class="[
              'mr-1.5 inline-flex h-8 items-center rounded-full px-3 text-sm font-semibold',
              calledBack ? 'bg-done text-done-foreground' : 'bg-muted text-muted-foreground',
            ]"
          >
            {{ calledBack ? 'Called back' : 'Not called back' }}
          </span>
          <Medal
            v-for="{ d, s } in won"
            :key="`${d.dancer.id}:${s.dance.id}`"
            :place="s.place"
            :tied="s.tied"
            :fresh="fresh === `${d.dancer.id}:${s.dance.id}`"
            :dance="s.dance.fullName || s.dance.name"
            size="lg"
          />
          <Medal
            v-if="overall"
            :place="overall.s!.place"
            :tied="overall.s!.tied"
            :fresh="fresh === `${overall.d.dancer.id}:overall`"
            dance="Overall"
            size="lg"
            trophy
          />
          <Medal
            v-for="{ d, s } in wonTrophyEvents"
            :key="`${d.dancer.id}:${s.dance.id}`"
            :place="s.place"
            :tied="s.tied"
            :fresh="fresh === `${d.dancer.id}:${s.dance.id}`"
            :dance="s.dance.fullName"
            size="lg"
            trophy
          />
          <span v-if="points" class="bg-blue-paper text-primary ml-1.5 inline-flex h-8 items-center rounded-full px-3 text-sm font-semibold">
            {{ points === 1 ? 'Championship point' : `${points} championship points` }}
          </span>
          <span v-if="unplaced" class="text-muted-foreground text-sm font-medium">Didn’t place</span>
          <span
            v-if="waiting"
            class="bg-muted text-muted-foreground border-strong ml-1.5 inline-flex h-8 items-center gap-1.5 rounded-full border border-dashed px-3 text-sm font-semibold"
          >
            <Hourglass class="size-3.5" stroke-width="2.4" aria-hidden="true" />
            Results to come
          </span>
          <span v-if="settled && day.phase === 'today' && !won.length && !overall && !wonTrophyEvents.length && !teamWins.length" class="text-muted-foreground text-sm">Every result is in</span>
        </span>
        <!-- Their teams' placings, each beside its team's name. -->
        <span v-if="teamWins.length" class="col-span-full grid gap-1.5 border-t pt-3">
          <span v-for="t in teamWins" :key="t.d.dancer.id" class="flex min-w-0 items-center gap-1">
            <Medal
              v-for="p in t.placings"
              :key="p.id"
              :place="p.s.place"
              :tied="p.s.tied"
              :fresh="fresh === `${t.d.dancer.id}:${p.id}`"
              :dance="`${t.d.dancer.fullName}, ${p.dance}`"
              size="md"
            />
            <span class="text-callout ml-1.5 min-w-0 truncate font-semibold" aria-hidden="true">{{ t.d.dancer.fullName }}</span>
          </span>
        </span>
        <span v-if="nextFacts" class="text-callout col-span-full font-medium">{{ nextFacts }}</span>
      </RouterLink>

      <p
        v-if="!dances.length"
        class="text-muted-foreground px-4 pb-4 text-sm"
      >
        No dances listed for this age group yet.
      </p>
    </template>

    <template v-if="bare">
      <div v-for="d in shown" :key="d.dancer.id">
        <p v-if="multi" class="text-muted-foreground px-4 pt-3 pb-1 text-footnote font-semibold">
          {{ label(d) }}
        </p>
        <p v-if="d.group?.notChampionship" class="text-muted-foreground flex items-center gap-1 px-4 pt-2 pb-1 text-sm">
          <CircleSlash class="size-3.5 shrink-0" aria-hidden="true" />
          Not run as a championship
        </p>
        <ul v-if="d.dances.length" class="rows-engraved [--inset:1rem] [--inset-end:1rem]">
          <li v-if="d.calledBack != null" :class="[ROW, rowSize]">
            <span class="text-callout font-medium">Callbacks</span>
            <span :class="['text-sm font-semibold', d.calledBack ? 'text-done-foreground' : 'text-muted-foreground']">
              {{ d.calledBack ? 'Called back' : 'Not called back' }}
            </span>
          </li>
          <li v-for="s in d.dances" :key="s.dance.id">
            <!-- The dance's name always shows in full: it wraps, and on a narrow
                 card (or with big text) the state drops below it. -->
            <RouterLink
              :to="groupRoute(d, s.dance.id)"
              :class="['press-row focus-inset relative flex flex-wrap items-center gap-x-3 gap-y-1', rowSize]"
            >
              <span
                :class="[
                  'min-w-[9rem] flex-1 break-words',
                  lg ? 'text-base' : 'text-callout',
                  'font-medium',
                ]"
              >
                {{ s.dance.fullName || s.dance.name }}
              </span>
              <DanceStatusChip class="ml-auto" :status="s" :fresh="fresh === `${d.dancer.id}:${s.dance.id}`" />
              <!-- The details take the row's full width below. Each fact wraps
                   as a whole, its separator at the line's end. -->
              <span v-if="detail(s).length" class="text-muted-foreground basis-full text-sm">
                <template v-for="(bit, n) in detail(s)" :key="bit">
                  <span class="inline-block">{{ bit }}{{ n < detail(s).length - 1 ? '&nbsp;·' : '' }}</span>{{ ' ' }}
                </template>
              </span>
            </RouterLink>
          </li>
          <li v-if="d.overall">
            <RouterLink :to="groupRoute(d, 'overall')" :class="['press-row focus-inset', ROW, rowSize]">
              <span :class="['font-semibold', lg ? 'text-base' : 'text-callout']">Overall</span>
              <DanceStatusChip
                v-if="d.overall.state !== 'later'"
                :status="d.overall"
                :fresh="fresh === `${d.dancer.id}:overall`"
                trophy
              />
              <span v-else class="text-muted-foreground text-sm">After all dances</span>
            </RouterLink>
          </li>
          <!-- Trophies across age groups they can win, after Overall and worded
               the same way; each opens its page. One danced on its own is
               scheduled like a dance, with its dance under its name. -->
          <li v-for="s in d.trophyEvents" :key="s.dance.id">
            <RouterLink
              :to="{ name: 'competition.trophyEvent', params: { competitionId, trophyEventId: s.dance.id } }"
              :class="[
                'press-row focus-inset',
                s.danced ? ['relative flex flex-wrap items-center gap-x-3 gap-y-1', rowSize] : [ROW, rowSize],
              ]"
            >
              <span :class="['min-w-0 flex-1 break-words', s.danced && 'min-w-[9rem]']">
                <span :class="['block font-semibold', lg ? 'text-base' : 'text-callout']">{{ s.dance.fullName }}</span>
                <span v-if="s.danceName" class="text-muted-foreground block text-sm">{{ s.danceName }}</span>
              </span>
              <DanceStatusChip
                v-if="s.state !== 'later'"
                :class="s.danced && 'ml-auto'"
                :status="s"
                :fresh="fresh === `${d.dancer.id}:${s.dance.id}`"
                trophy
              />
              <span v-else class="text-muted-foreground shrink-0 text-sm">After all dances</span>
              <span v-if="detail(s).length" class="text-muted-foreground basis-full text-sm">
                <template v-for="(bit, n) in detail(s)" :key="bit">
                  <span class="inline-block">{{ bit }}{{ n < detail(s).length - 1 ? '&nbsp;·' : '' }}</span>{{ ' ' }}
                </template>
              </span>
            </RouterLink>
          </li>
        </ul>
        <p v-else class="text-muted-foreground px-4 py-3 text-sm">No dances listed for this age group yet.</p>
      </div>
    </template>
  </article>
</template>
