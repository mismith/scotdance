<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import { Bell, Check, ChevronRight } from '@lucide/vue'
import { useFollowing } from '@/composables/useFollowing'
import { useHiddenAs } from '@/composables/useHiddenAs'
import CompetitionName from '@/components/CompetitionName.vue'
import DancersPill from '@/components/DancersPill.vue'
import DateTile from '@/components/DateTile.vue'
import LinkRail from '@/components/LinkRail.vue'
import VisibilityChip from '@/components/VisibilityChip.vue'
import { useMeStore } from '@/stores/me'
import { countryName } from '@/lib/flagEmoji'
import { isSameDay } from '@/lib/format'
import type { RailPosition } from '@/lib/linked'
import { placeFlag } from '@/lib/submitCountries'
import type { Competition } from '@/types/competition'

// A competition as a row: a calendar date block (what people scan for, pink
// while it's on), the name, the town, then a short note ("Day 2 of 2"), and
// your dancers as coloured stars (or "Alerts on", with none). Its admins also see the shield and, until
// it's published, how it's hidden. The name marks its organisation where it
// says it (CompetitionName); on that organisation's own page (`within`),
// without it in front. Lists put these in a frameless `rows-engraved` list with
// `[--inset:4.5rem]`, so hairlines line up with the name. Linked
// competitions sit together in a list, their date tiles joined by a blue
// bar (`rail`), with no separator between them (ADR 0007 §8). Among its
// linked ones on Overview, the one you're on (`current`) is ticked, and
// isn't a link.
const props = withDefaults(
  defineProps<{
    competition: Omit<Competition, 'date'> & { id?: string; date?: number | string }
    to: RouteLocationRaw
    /** Its alerts are on (ADR 0008): said when none of your dancers are entered. */
    alerts?: boolean
    /** Your favourite dancers entered here (aggregate id, first name). */
    dancers?: Array<{ id: string; name: string }>
    /** On today. Pass it when the schedule's later days are known; otherwise the start date decides. */
    today?: boolean
    /** Its id, when `competition` doesn't carry one. */
    competitionId?: string
    /** Shield it when you're its admin (off where every row is yours). */
    markManaged?: boolean
    /** As everyone else sees it: no shield, no visibility. */
    preview?: boolean
    /** A word on where it's at: "Day 2 of 2", "Results posted", "Published". */
    note?: string | null
    /** How the note reads: live (pink, on the day), venue (amber: somewhere else), or muted. */
    noteTone?: 'live' | 'venue' | 'muted'
    /** On its linked group's rail, and where. */
    rail?: RailPosition
    /** The one you're on, among its linked ones: ticked, and not a link. */
    current?: boolean
    /** Go there in place of this page (switching between linked competitions). */
    replace?: boolean
    /** On this organisation's page: its name without the organisation in front. */
    within?: string | null
    /** Under the day: the weekday, or the year where years mix (Search). */
    below?: 'weekday' | 'year'
    /** Its country's flag after the town (useLocationFilter's flagsFor says when). */
    flag?: boolean
  }>(),
  {
    alerts: false,
    dancers: () => [],
    today: undefined,
    competitionId: undefined,
    markManaged: true,
    preview: false,
    note: null,
    noteTone: 'muted',
    rail: null,
    replace: false,
    current: false,
    within: null,
    below: 'weekday',
    flag: false,
  },
)

const following = useFollowing()
const me = useMeStore()
const today = computed(() => props.today ?? isSameDay(props.competition.date))
const hiddenAs = useHiddenAs()
const id = computed(() => props.competitionId ?? props.competition.id)
const managed = computed(() => props.markManaged && !props.preview && !!id.value && me.organises(id.value))
const hidden = computed(() => (props.preview ? null : hiddenAs(id.value, props.competition)))
const flagEmoji = computed(() => (props.flag ? placeFlag(props.competition) : null))
</script>

<template>
  <li :class="[rail && 'relative', (rail === 'middle' || rail === 'last') && 'bg-none!']">
    <LinkRail :rail="rail" />
    <component
      :is="current ? 'div' : RouterLink"
      v-bind="current ? { 'aria-current': 'true' } : { to, replace }"
      :class="['flex min-h-16 items-center gap-3 py-2.5 pr-3 pl-4', !current && 'press-row focus-inset']"
    >
      <DateTile
        :date="competition.date"
        :below="below"
        :managed="managed"
        :today="today"
      />
      <span class="min-w-0 flex-1">
        <span class="line-clamp-2 text-base leading-snug font-semibold">
          <CompetitionName :competition="competition" :within="within" />
        </span>
        <span v-if="competition.location || flagEmoji" class="text-muted-foreground flex items-center gap-1.5 text-sm">
          <span v-if="competition.location" class="truncate">{{ competition.location }}</span>
          <span v-if="flagEmoji" class="shrink-0" role="img" :aria-label="countryName(competition.country ?? '')">{{ flagEmoji }}</span>
        </span>
        <span v-if="managed" class="sr-only">You can manage this.</span>
        <span v-if="note || hidden || (alerts && !dancers.length)" class="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <VisibilityChip :visibility="hidden" />
          <span
            v-if="note"
            :class="['text-sm font-medium', noteTone === 'live' ? 'text-live' : noteTone === 'venue' ? 'text-next-foreground' : 'text-muted-foreground']"
          >{{ note }}</span>
          <span v-if="alerts && !dancers.length" class="text-muted-foreground inline-flex items-center gap-1 text-sm">
            <Bell class="text-primary size-3.5 fill-current" aria-hidden="true" /> Notifications on
          </span>
        </span>
        <!-- Yours somewhere in it: a pill, part of the row. -->
        <DancersPill
          v-if="dancers.length"
          class="mt-1.5"
          :colors="dancers.map((x) => following.colorFor(x.id))"
          :names="dancers.map((x) => x.name)"
        />
      </span>
      <template v-if="current">
        <Check class="text-primary size-5 shrink-0" stroke-width="2.6" aria-hidden="true" />
        <span class="sr-only">This one</span>
      </template>
      <ChevronRight v-else class="text-muted-foreground size-5 shrink-0" />
    </component>
  </li>
</template>
