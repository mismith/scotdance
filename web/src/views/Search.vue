<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { refDebounced, useOnline } from '@vueuse/core'
import { ChevronRight, CloudOff, Hash, Info, LoaderCircle, MapPin, Search, SearchX, X } from '@lucide/vue'
import AppBar from '@/components/nav/AppBar.vue'
import Button from '@/components/ui/Button.vue'
import Avatar from '@/components/Avatar.vue'
import CompetitionDateRow from '@/components/CompetitionDateRow.vue'
import EmptyState from '@/components/EmptyState.vue'
import FollowButton from '@/components/FollowButton.vue'
import NumberCard from '@/components/NumberCard.vue'
import OrganisationMark from '@/components/OrganisationMark.vue'
import Skeleton from '@/components/Skeleton.vue'
import CompetitionPicker from '@/components/search/CompetitionPicker.vue'
import SearchStart from '@/components/search/SearchStart.vue'
import { useCompetitionChoices } from '@/components/search/useCompetitionChoices'
import { useScrolledPast } from '@/composables/useScrolledPast'
import { usePageTitle } from '@/composables/usePageTitle'
import { useCompetitions } from '@/composables/useCompetitions'
import { useCrisp } from '@/composables/useCrisp'
import { useFollowing } from '@/composables/useFollowing'
import { useRecentSearches } from '@/composables/useRecentSearches'
import { useLocationFilter } from '@/composables/useLocationFilter'
import { useOrganisations } from '@/composables/useOrganisations'
import { useCompetitionLinks } from '@/composables/useCompetitionLinks'
import { groupInPlace, railRows } from '@/lib/linked'
import { useFavoritesStore } from '@/stores/favorites'
import { fetchDancers } from '@/lib/competitionData'
import { lookupEntityId, lookupVenueId } from '@/lib/entityIndex'
import { isBeforeToday } from '@/lib/format'
import { settle } from '@/lib/settle'
import {
  searchAll,
  type SearchAllResults,
  type SearchEntityType,
    type SearchPlaceGroup,
} from '@/lib/searchAll'
import type { EnrichedDancer } from '@/types/competition'

usePageTitle(['Search'])

// A failed search says whose end it's on: no signal, or search itself.
const online = useOnline()
const route = useRoute()
const router = useRouter()
const following = useFollowing()
const favorites = useFavoritesStore()
// Linked competitions that both match sit together, at the better match (ADR 0007 §8).
const { linkOf, othersLine } = useCompetitionLinks()
const competitionRows = computed(() =>
  railRows(groupInPlace(results.value.competitions.hits, linkOf)).map(({ item, rail, alone }) => ({ c: item, rail, note: alone ? othersLine(item) : null })),
)
const recentSearches = useRecentSearches()
const locationFilter = useLocationFilter()

const titleEl = ref<HTMLElement | null>(null)
const scrolledPast = useScrolledPast(titleEl)

// ─── By name (every competition) ────────────────────────────────────────────
const q = ref(String(route.query.q ?? ''))
// Digits (or #134) are a number on someone's card, looked up in one
// competition. They're searched as a name too: "2026" is in plenty.
const num = computed(() => /^#?(\d{1,5})$/.exec(q.value.trim())?.[1] ?? '')
const isNumber = computed(() => !!num.value)
const qDebounced = refDebounced(q, 250)
const qForRecent = refDebounced(q, 2000)
watch(qForRecent, (v) => v.trim().length > 2 && !isNumber.value && recentSearches.record(v))

const empty: SearchAllResults = {
  competitions: { hits: [], total: 0 },
  dancers: { groups: [], total: 0 },
  judges: { groups: [], total: 0 },
  pipers: { groups: [], total: 0 },
  places: { groups: [], total: 0 },
  organisations: { counts: {} },
}
const results = shallowRef<SearchAllResults>(empty)
const searching = ref(false)
const failed = ref(false)

async function run(text: string, perGroup = 5, types?: SearchEntityType[]) {
  const t = text.trim()
  if (!t) {
    results.value = empty
    failed.value = false
    return
  }
  searching.value = true
  failed.value = false
  try {
    const out = await searchAll({ q: t, perGroup, types })
    if (q.value.trim() !== t) return
    results.value = types ? { ...results.value, ...Object.fromEntries(types.map((k) => [k, out[k]])) } : out
  } catch {
    if (q.value.trim() !== t) return
    failed.value = true
    results.value = empty
  } finally {
    if (q.value.trim() === t) searching.value = false
  }
}
watch(qDebounced, (v) => run(v), { immediate: true })

// Organisations are few, so they're matched here rather than on the server:
// by name, short name or where they're based, and only those with a listed
// competition (as on their list), which search counts.
const { organisations } = useOrganisations()
const listedCount = (id: string) => results.value.organisations.counts[id] ?? 0
const organisationHits = computed(() => {
  const t = qDebounced.value.trim().toLowerCase()
  if (t.length < 2) return []
  return organisations.value
    .filter((o) => listedCount(o.id) > 0 && [o.name, o.shortName, o.location].some((v) => (v ?? '').toLowerCase().includes(t)))
    .slice(0, 5)
})

// One dancer spelled two ways is two dancers here, as they're matched by name.
// (The other way round, two who share a name, is on their page: NotMyDancer.)
const crisp = useCrisp()
const reportSpelling = () => crisp.open(`A dancer’s name is spelled wrong. I searched for “${q.value.trim()}”.\nSpelled wrong: \nShould be: `)

const hasQuery = computed(() => q.value.trim().length > 0)
const loadingName = computed(() => searching.value || (hasQuery.value && q.value.trim() !== qDebounced.value.trim()))
const nothing = computed(() => {
  const r = results.value
  return (
    !r.dancers.groups.length &&
    !r.competitions.hits.length &&
    !r.judges.groups.length &&
    !r.pipers.groups.length &&
    !r.places.groups.length &&
    !organisationHits.value.length
  )
})

// Search finds people and venues by name; their pages go by id. Look the
// ids up as soon as results arrive, so each row is a real link by the time
// it's tapped. One tapped sooner holds its press and spins until it can go.
type PersonType = 'dancers' | 'judges' | 'pipers'
const ids = ref<Record<string, string | null>>({})
const keyOf = (type: PersonType | 'venues', name: string) => `${type}:${name}`
const lookup = (type: PersonType | 'venues', name: string, locality?: string | null, location?: string | null) =>
  type === 'venues' ? lookupVenueId(name, locality ?? null, location ?? null) : lookupEntityId(type, name)
watch(results, (r) => {
  const wanted: ReadonlyArray<readonly [PersonType | 'venues', string, string | null | undefined, string | null | undefined]> = [
    ...(['dancers', 'judges', 'pipers'] as const).flatMap((t) => r[t].groups.filter((g) => !g.id).map((g) => [t, g.name, null, null] as const)),
    ...r.places.groups.filter((g) => g.kind === 'venue').map((g) => ['venues', g.name, g.locality, g.location] as const),
  ]
  for (const [type, name, locality, location] of wanted) {
    const key = keyOf(type, name)
    if (key in ids.value) continue
    void lookup(type, name, locality, location).then((id) => (ids.value = { ...ids.value, [key]: id }))
  }
})
const ROUTES = {
  dancers: ['dancer.info', 'dancerId'],
  judges: ['judge.info', 'judgeId'],
  pipers: ['piper.info', 'piperId'],
  venues: ['venue.info', 'venueId'],
} as const
function linkTo(type: PersonType | 'venues', name: string, known?: string) {
  const id = known ?? ids.value[keyOf(type, name)]
  return id ? { name: ROUTES[type][0], params: { [ROUTES[type][1]]: id } } : null
}
const opening = ref<string | null>(null)
async function openLate(type: PersonType | 'venues', name: string, locality?: string | null, location?: string | null) {
  const key = keyOf(type, name)
  opening.value = key
  const id = await lookup(type, name, locality, location)
  if (opening.value !== key) return
  opening.value = null
  if (id) router.push({ name: ROUTES[type][0], params: { [ROUTES[type][1]]: id } })
}

function openArea(g: SearchPlaceGroup) {
  locationFilter.setRegion({
    country: g.country ?? null,
    regions: g.region ? [g.region] : [],
    locality: g.kind === 'locality' ? (g.locality ?? g.name) : null,
  })
  router.push({ name: 'competitions' })
}

// ─── By number (one competition) ────────────────────────────────────────────
// Numbers change at every competition, so number search always looks inside
// one: the likeliest, on today or else the nearest (yours first on a tie).
const { competitions, loading: competitionsLoading } = useCompetitions(ref(false))
// Read whenever it can show: a number typed, or the competition on today
// before anything is.
const choices = useCompetitionChoices(competitions, computed(() => isNumber.value || !hasQuery.value))
const competitionId = ref<string>(String(route.query.in ?? ''))
// A link's competition, or one picked here, stays put. Otherwise the choice
// follows the likeliest as more becomes known (a schedule saying a
// competition is still on, your dancers' entries), until a number is typed.
const chosen = ref(!!competitionId.value)
watch(
  choices,
  (list) => {
    if (!list.length) return
    // An old link's competition that isn't on any more falls back too.
    if (!list.some((c) => c.id === competitionId.value)) chosen.value = false
    if (!chosen.value) competitionId.value = list[0].id
  },
  { immediate: true },
)
function choose(id: string) {
  competitionId.value = id
  chosen.value = true
}
const todayChoice = computed(() => choices.value.find((c) => c.today) ?? null)
// Today's competition, tapped: the field, with the number pad up. Set on the
// element and focused in the same tap, or iOS won't open the keyboard. The
// pad has no letters, so it's only until the field is left.
function searchByNumber(id?: string) {
  if (id) choose(id)
  const el = searchInput.value
  if (!el) return
  el.inputMode = 'numeric'
  el.focus()
  el.addEventListener('blur', () => (el.inputMode = 'search'), { once: true })
}
// The address keeps the search and, for a number, the competition. One
// watcher, so two replaces from the same old query can't undo each other.
// Immediate: coming from Home, the competitions are already loaded, so the
// competition is picked before this watcher exists. (`by` is from old links.)
watch(
  [q, competitionId],
  ([v, id]) =>
    router.replace({
      query: { ...route.query, q: v || undefined, by: undefined, in: (isNumber.value && id) || undefined },
    }),
  { immediate: true },
)

// A big competition's dancer list is a heavy read: only once a number is typed.
const entries = shallowRef<EnrichedDancer[]>([])
const loadingEntries = ref(false)
watch(
  [competitionId, isNumber],
  async ([id, typedNumber]) => {
    if (!typedNumber) return
    entries.value = []
    if (!id) return
    loadingEntries.value = true
    try {
      const b = await fetchDancers(id)
      if (id === competitionId.value) entries.value = b.dancers
    } catch {
      entries.value = []
    } finally {
      if (id === competitionId.value) loadingEntries.value = false
    }
  },
  { immediate: true },
)

watch(num, (n) => n && (chosen.value = true))
// One row per person: someone entered in two age groups has one number.
const numberMatches = computed(() => {
  if (!num.value) return []
  const byPerson = new Map<string, { dancer: EnrichedDancer; groups: string[] }>()
  for (const d of entries.value) {
    if (d.number == null || !String(d.number).startsWith(num.value)) continue
    const key = d.dancerId ?? `${d.number}:${d.fullName}`
    const hit = byPerson.get(key)
    if (hit) hit.groups.push(d.group?.fullName ?? '')
    else byPerson.set(key, { dancer: d, groups: [d.group?.fullName ?? ''] })
  }
  return [...byPerson.values()].sort((a, b) => (a.dancer.number ?? 0) - (b.dancer.number ?? 0)).slice(0, 12)
})
// The dancer whose number it is, if anyone's, gets a big card; the rest
// whose numbers start with it are rows, the digits typed heaviest.
const exact = computed(() => numberMatches.value.find((m) => String(m.dancer.number) === num.value) ?? null)
const others = computed(() => numberMatches.value.filter((m) => m !== exact.value))
const typed = (n: number | string | undefined) => String(n ?? '').slice(0, num.value.length)
const untyped = (n: number | string | undefined) => String(n ?? '').slice(num.value.length)
const colorOf = (d: EnrichedDancer) => (following.isFollowing(d) ? following.colorFor(following.followedIn(d)) : null)

const competitionName = computed(
  () => choices.value.find((c) => c.id === competitionId.value)?.competition.name ?? '',
)

// No one has the number, or no one has theirs yet.
const noNumber = computed(() =>
  entries.value.length
    ? {
        title: `No dancer with number ${num.value} at ${competitionName.value}.`,
        description: 'Check the number on their card, or look in another competition.',
      }
    : {
        title: `The dancer list for ${competitionName.value} hasn’t been posted yet.`,
        description: 'Numbers appear here once the organisers post their entries.',
      },
)

const searchInput = ref<HTMLInputElement | null>(null)
</script>

<template>
  <div class="flex flex-1 flex-col pb-[calc(var(--chrome-bottom)+1.5rem)]">
    <AppBar title="Search" :show-title="scrolledPast" :back="false" />

    <main class="mx-auto w-full max-w-3xl space-y-4 px-4 pt-[calc(var(--chrome-top)+0.25rem)]">
      <header ref="titleEl" class="pt-1.5">
        <h1 class="text-hero">Search</h1>
      </header>

      <!-- What the page is for: an edge and size no other field has. -->
      <label
        class="ring-primary focus-within:outline-primary/30 flex h-16 items-center gap-3 rounded-full bg-(--card) pr-2.5 pl-5 ring-2 ring-inset focus-within:outline-4"
      >
        <Search class="text-primary size-6 shrink-0" stroke-width="2.4" aria-hidden="true" />
        <input
          ref="searchInput"
          v-model="q"
          type="search"
          inputmode="search"
          enterkeyhint="search"
          autocomplete="off"
          placeholder="Name, number, or place"
          aria-label="Search"
          class="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-[1.0625rem] outline-none"
          @keydown.enter="searchInput?.blur()"
        />
        <button
          v-if="q"
          type="button"
          class="text-muted-foreground press flex size-11 shrink-0 items-center justify-center rounded-full"
          aria-label="Clear search"
          @click="q = ''"
        >
          <X class="size-5" />
        </button>
      </label>

      <!-- A number: where to look, then who has it. -->
      <template v-if="isNumber">
        <Skeleton v-if="!choices.length && competitionsLoading" class="h-11 w-64 rounded-full!" aria-busy="true" />
        <template v-else-if="choices.length">
          <CompetitionPicker :model-value="competitionId" :choices="choices" @update:model-value="choose" />

          <!-- The match first, its card bigger, then numbers that start the same. -->
          <div
            v-if="exact"
            :class="['-mx-4 flex items-center pr-1', settle]"
          >
            <RouterLink
              :to="{ name: 'competition.dancer', params: { competitionId, dancerId: exact.dancer.id } }"
              class="press-row focus-inset flex min-w-0 flex-1 items-center gap-4 py-4 pl-4"
            >
              <NumberCard
                :number="exact.dancer.number"
                size="md"
                :color="colorOf(exact.dancer)"
              />
              <span class="min-w-0">
                <span class="text-title line-clamp-2">{{ exact.dancer.fullName }}</span>
                <span class="text-muted-foreground block truncate text-sm">{{ exact.groups.filter(Boolean).join(' · ') }}</span>
              </span>
            </RouterLink>
            <FollowButton :dancer="exact.dancer" />
          </div>

          <ul v-if="others.length" :class="['rows-engraved -mx-4 [--inset:4.5rem] [--inset-end:1rem]', settle]">
            <li v-for="{ dancer: d, groups } in others" :key="d.id" class="flex items-center pr-1">
              <RouterLink
                :to="{ name: 'competition.dancer', params: { competitionId, dancerId: d.id } }"
                class="press-row focus-inset flex min-h-16 min-w-0 flex-1 items-center gap-3 py-2 pl-4"
                :aria-label="`${d.number} ${d.fullName}`"
              >
                <!-- Their card, with the digits typed so far in bold. -->
                <NumberCard :number="d.number" :color="colorOf(d)" size="xs" aria-hidden="true">
                  <span class="font-extrabold">{{ typed(d.number) }}</span><span class="font-medium text-[color-mix(in_oklab,var(--color-paper-ink)_62%,var(--color-paper))]">{{ untyped(d.number) }}</span>
                </NumberCard>
                <span class="min-w-0">
                  <span class="block text-base font-semibold break-words">{{ d.fullName }}</span>
                  <span class="text-muted-foreground block truncate text-sm">{{ groups.filter(Boolean).join(' · ') }}</span>
                </span>
              </RouterLink>
              <FollowButton :dancer="d" />
            </li>
          </ul>
          <template v-if="!numberMatches.length">
            <p v-if="loadingEntries" class="text-muted-foreground text-center text-base">Looking…</p>
            <!-- Just a line when something below has it in its name. -->
            <p v-else-if="!nothing" class="text-muted-foreground px-1 text-sm">{{ noNumber.title }}</p>
            <EmptyState v-else size="inline" :icon="entries.length ? SearchX : Hash" :title="noNumber.title" :description="noNumber.description" />
          </template>

          <p class="text-muted-foreground flex items-center gap-2 px-1 text-sm">
            <Info class="size-4 shrink-0" aria-hidden="true" />
            Numbers change at every competition, so this looks in one competition at a time.
          </p>
        </template>
        <EmptyState
          v-else-if="nothing"
          :icon="Hash"
          title="No competitions on right now"
          description="Numbers change at every competition, so this only looks in competitions within a month of today. Search by name to find anyone."
        />
      </template>

      <SearchStart v-if="!hasQuery" :today="todayChoice" @search="q = $event" @number="searchByNumber" />

      <EmptyState
        v-else-if="failed && !isNumber"
        size="inline"
        :icon="CloudOff"
        title="Search isn’t working right now"
        :description="online ? 'Try again in a minute, or browse in the meantime.' : 'You’re offline. Check your connection, then try again.'"
      >
        <Button variant="primary" @click="run(q)">Try again</Button>
        <Button v-if="online" :to="{ name: 'competitions' }">Browse competitions</Button>
      </EmptyState>
      <div v-else-if="loadingName && nothing && !isNumber" class="rows-engraved -mx-4 [--inset:4.5rem] [--inset-end:1rem]" aria-busy="true">
        <span class="sr-only">Searching…</span>
        <div v-for="i in 4" :key="i" class="flex min-h-16 items-center gap-3 py-2 pr-4 pl-4">
          <Skeleton class="size-10 shrink-0 rounded-full!" />
          <div class="flex-1 space-y-2">
            <Skeleton class="h-4 w-1/2" />
            <Skeleton class="h-3.5 w-1/3" />
          </div>
        </div>
      </div>
      <EmptyState
        v-else-if="nothing && !isNumber"
        size="inline"
        :icon="SearchX"
        :title="`Nothing matches “${q.trim()}”.`"
        description="Check the spelling, or try just a first or last name."
      />

      <template v-else-if="!nothing">
        <section v-if="results.dancers.groups.length" :class="['space-y-2', settle]">
          <h2 class="text-section">Dancers</h2>
          <ul class="rows-engraved -mx-4 [--inset:4.5rem] [--inset-end:1rem]">
            <li v-for="g in results.dancers.groups" :key="g.id ?? g.name">
              <component
                :is="linkTo('dancers', g.name, g.id) ? RouterLink : 'button'"
                :to="linkTo('dancers', g.name, g.id) ?? undefined"
                :type="linkTo('dancers', g.name, g.id) ? undefined : 'button'"
                :data-tapping="opening === keyOf('dancers', g.name) || undefined"
                class="press-row focus-inset flex min-h-16 w-full items-center gap-3 py-2 pr-3 pl-4 text-left"
                @click="!linkTo('dancers', g.name, g.id) && openLate('dancers', g.name)"
              >
                <span class="flex w-11 shrink-0 justify-center">
                  <Avatar :name="g.name" :color="following.colorFor(g.id ?? ids[keyOf('dancers', g.name)])" />
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block text-base font-semibold break-words">{{ g.name }}</span>
                  <span class="text-muted-foreground block truncate text-sm">
                    {{ [g.location, `${g.competitions} competition${g.competitions === 1 ? '' : 's'}`].filter(Boolean).join(' · ') }}
                  </span>
                </span>
                <LoaderCircle v-if="opening === keyOf('dancers', g.name)" class="text-muted-foreground size-5 shrink-0 animate-spin" aria-hidden="true" />
                <ChevronRight v-else class="text-muted-foreground size-5 shrink-0" aria-hidden="true" />
              </component>
            </li>
          </ul>
          <Button
            v-if="results.dancers.total > results.dancers.groups.length"
            variant="plain"
            block
            @click="run(q, 50, ['dancers'])"
          >
            Show all {{ results.dancers.total }} dancers
          </Button>
          <p v-if="crisp.available" class="text-muted-foreground text-sm">
            Name spelled wrong, or one dancer listed twice?
            <button type="button" class="text-primary font-semibold underline-offset-2 hover:underline" @click="reportSpelling">Report it</button>
          </p>
        </section>

        <section v-if="results.competitions.hits.length" :class="['space-y-2', settle]">
          <h2 class="text-section">Competitions</h2>
          <ul class="rows-engraved -mx-4 [--inset:4.5rem] [--inset-end:1rem]">
            <CompetitionDateRow
              v-for="{ c, rail, note } in competitionRows"
              :key="c.id"
              :competition="c"
              :below="isBeforeToday(c.date) ? 'year' : 'weekday'"
              :to="{ name: 'competition.info', params: { competitionId: c.id } }"
              :alerts="favorites.isFavorite('competitions', c.id)"
              :rail="rail"
              :note="note"
            />
          </ul>
        </section>

        <section v-for="t in (['judges', 'pipers'] as const)" v-show="results[t].groups.length" :key="t" :class="['space-y-2', settle]">
          <h2 class="text-section">{{ t === 'judges' ? 'Judges' : 'Pipers' }}</h2>
          <ul class="rows-engraved -mx-4 [--inset:4.5rem] [--inset-end:1rem]">
            <li v-for="g in results[t].groups" :key="g.name">
              <component
                :is="linkTo(t, g.name, g.id) ? RouterLink : 'button'"
                :to="linkTo(t, g.name, g.id) ?? undefined"
                :type="linkTo(t, g.name, g.id) ? undefined : 'button'"
                :data-tapping="opening === keyOf(t, g.name) || undefined"
                class="press-row focus-inset flex min-h-16 w-full items-center gap-3 py-2 pr-3 pl-4 text-left"
                @click="!linkTo(t, g.name, g.id) && openLate(t, g.name)"
              >
                <span class="flex w-11 shrink-0 justify-center">
                  <Avatar :name="g.name" :image="g.image" tinted />
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block text-base font-semibold break-words">{{ g.name }}</span>
                  <span class="text-muted-foreground block truncate text-sm">
                    {{ [t === 'judges' ? 'Judge' : 'Piper', g.location].filter(Boolean).join(' · ') }}
                  </span>
                </span>
                <LoaderCircle v-if="opening === keyOf(t, g.name)" class="text-muted-foreground size-5 shrink-0 animate-spin" aria-hidden="true" />
                <ChevronRight v-else class="text-muted-foreground size-5 shrink-0" aria-hidden="true" />
              </component>
            </li>
          </ul>
        </section>

        <section v-if="results.places.groups.length" :class="['space-y-2', settle]">
          <h2 class="text-section">Places</h2>
          <ul class="rows-engraved -mx-4 [--inset:4.5rem] [--inset-end:1rem]">
            <li v-for="g in results.places.groups" :key="`${g.kind}:${g.name}`">
              <component
                :is="g.kind === 'venue' && linkTo('venues', g.name) ? RouterLink : 'button'"
                :to="(g.kind === 'venue' && linkTo('venues', g.name)) || undefined"
                :type="g.kind === 'venue' && linkTo('venues', g.name) ? undefined : 'button'"
                :data-tapping="opening === keyOf('venues', g.name) || undefined"
                class="press-row focus-inset flex min-h-16 w-full items-center gap-3 py-2 pr-3 pl-4 text-left"
                @click="g.kind !== 'venue' ? openArea(g) : !linkTo('venues', g.name) && openLate('venues', g.name, g.locality, g.location)"
              >
                <span class="flex w-11 shrink-0 justify-center">
                  <MapPin class="text-muted-foreground size-5" aria-hidden="true" />
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block text-base font-semibold break-words">{{ g.name }}</span>
                  <span class="text-muted-foreground block truncate text-sm">
                    {{ [g.parentLabel, `${g.count} competition${g.count === 1 ? '' : 's'}`].filter(Boolean).join(' · ') }}
                  </span>
                </span>
                <LoaderCircle v-if="opening === keyOf('venues', g.name)" class="text-muted-foreground size-5 shrink-0 animate-spin" aria-hidden="true" />
                <ChevronRight v-else class="text-muted-foreground size-5 shrink-0" aria-hidden="true" />
              </component>
            </li>
          </ul>
        </section>

        <section v-if="organisationHits.length" :class="['space-y-2', settle]">
          <h2 class="text-section">Organisations</h2>
          <ul class="rows-engraved -mx-4 [--inset:4.5rem] [--inset-end:1rem]">
            <li v-for="o in organisationHits" :key="o.id">
              <RouterLink :to="{ name: 'organisation.info', params: { organisationId: o.id } }" class="press-row focus-inset flex min-h-16 w-full items-center gap-3 py-2 pr-3 pl-4 text-left">
                <span class="flex w-11 shrink-0 justify-center">
                  <OrganisationMark :organisation="o" />
                </span>
                <span class="min-w-0 flex-1">
                  <span class="line-clamp-2 block text-base font-semibold">{{ o.name }}</span>
                  <span class="text-muted-foreground block truncate text-sm">
                    {{ [o.shortName, o.location, `${listedCount(o.id)} competition${listedCount(o.id) === 1 ? '' : 's'}`].filter(Boolean).join(' · ') }}
                  </span>
                </span>
                <ChevronRight class="text-muted-foreground size-5 shrink-0" aria-hidden="true" />
              </RouterLink>
            </li>
          </ul>
        </section>
      </template>
    </main>
  </div>
</template>
