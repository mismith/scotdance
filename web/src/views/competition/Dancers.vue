<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { useLocalStorage } from '@vueuse/core'
import { ArrowDownUp, Check, ChevronDown, Search, Star, Users, X } from '@lucide/vue'
import { useCompetition } from '@/composables/useCompetition'
import { useCompetitionSearch } from '@/composables/useCompetitionSearch'
import { useFollowing } from '@/composables/useFollowing'
import { injectInfoHeaderSetter } from '@/composables/useScrolledPast'
import type { EnrichedDancer } from '@/types/competition'
import { entryLine } from '@/lib/entries'
import Dialog from '@/components/Dialog.vue'
import EmptyState from '@/components/EmptyState.vue'
import FollowButton from '@/components/FollowButton.vue'
import NumberCard from '@/components/NumberCard.vue'
import Skeleton from '@/components/Skeleton.vue'
import Switch from '@/components/ui/Switch.vue'
import { selectionHaptic } from '@/lib/haptics'
import { useMorph } from '@/lib/morph'
import { dancerPlace } from '@/lib/competitionInfo'

// Every dancer, open by default (v3 showed names straight away; next hid them
// behind 30 collapsed age groups). Typing digits matches competitor numbers
// from the start ("23" finds 230–239); anything else matches names. The
// Overview's search hands over what you typed (?q=).
const route = useRoute()
const setHeader = injectInfoHeaderSetter()
const { competitionId, dancers, loadDancers } = useCompetition()
const following = useFollowing()

const loaded = ref(false)
onMounted(async () => {
  await loadDancers()
  loaded.value = true
})

type SortKey = 'group' | 'number' | 'lastName' | 'firstName'
const SORTS: Array<{ key: SortKey; label: string }> = [
  { key: 'group', label: 'Age group' },
  { key: 'number', label: 'Number' },
  { key: 'lastName', label: 'Last name' },
  { key: 'firstName', label: 'First name' },
]

const query = ref(typeof route.query.q === 'string' ? route.query.q : '')
const sortBy = useLocalStorage<SortKey>('dancers:sort:v4', 'group')
const sortLabel = computed(() => SORTS.find((s) => s.key === sortBy.value)?.label ?? SORTS[0].label)
// Remembered across competitions; ignored where none of your dancers are entered.
const onlyMine = useLocalStorage('dancers:onlyMine', false)
const anyFollowedHere = computed(() => dancers.value.some((d) => following.isFollowing(d)))
const mineOnly = computed(() => onlyMine.value && anyFollowedHere.value)

// Sort: a small menu that grows out of its pill.
const sortMenu = useMorph()
function pick(key: SortKey) {
  if (key !== sortBy.value) selectionHaptic()
  sortBy.value = key
  sortMenu.hide()
}

// Tap an age group's heading to fold it away, as in v3: parents close the
// groups they don't need, one by one from the top, until theirs comes up.
// Everything starts open; what you close is remembered per competition, so
// it's still sorted when you come back mid-day. A search or "Only my dancers"
// shows everyone, so a closed group never hides a match.
const closedByCompetition = useLocalStorage<Record<string, string[]>>('dancers:closed', {})
const closed = computed(() => new Set(closedByCompetition.value[competitionId.value] ?? []))
const canCollapse = computed(() => sortBy.value === 'group' && sections.value.length > 1 && !query.value.trim() && !mineOnly.value)
const isClosed = (key: string) => canCollapse.value && closed.value.has(key)
function toggleClosed(key: string) {
  selectionHaptic()
  const next = new Set(closed.value)
  if (!next.delete(key)) next.add(key)
  const all = { ...closedByCompetition.value }
  if (next.size) all[competitionId.value] = [...next]
  else delete all[competitionId.value]
  closedByCompetition.value = all
}

const num = (d: EnrichedDancer) => (d.number != null && Number.isFinite(d.number) ? d.number : Infinity)

const matched = useCompetitionSearch(dancers, query)
const filtered = computed(() => (mineOnly.value ? matched.value.filter((d) => following.isFollowing(d)) : matched.value))

interface Section {
  key: string
  label: string
  rows: EnrichedDancer[]
}

const sections = computed<Section[]>(() => {
  const list = [...filtered.value]
  if (sortBy.value === 'number') {
    return [{ key: 'all', label: 'By number', rows: list.sort((a, b) => num(a) - num(b)) }]
  }
  if (sortBy.value === 'lastName' || sortBy.value === 'firstName') {
    const k = sortBy.value
    // A team goes by its name either way.
    const by = (d: EnrichedDancer) => (d.team ? d.fullName : (d[k] ?? ''))
    list.sort((a, b) => by(a).localeCompare(by(b)))
    const map = new Map<string, EnrichedDancer[]>()
    for (const d of list) {
      const letter = (by(d) || '?').trim().charAt(0).toUpperCase() || '?'
      map.set(letter, [...(map.get(letter) ?? []), d])
    }
    return [...map.entries()].map(([letter, rows]) => ({ key: letter, label: letter, rows }))
  }
  const map = new Map<string, Section & { order: number }>()
  for (const d of list) {
    const key = d.group?.id ?? 'none'
    let s = map.get(key)
    if (!s) {
      s = { key, label: d.group?.fullName || 'No age group', rows: [], order: d.group?._order ?? Infinity }
      map.set(key, s)
    }
    s.rows.push(d)
  }
  return [...map.values()]
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
    .map((s) => ({ ...s, rows: s.rows.sort((a, b) => num(a) - num(b)) }))
})

const followedCount = computed(() => dancers.value.filter((d) => following.isFollowing(d)).length)

const MENU_ROW = 'press-row focus-inset flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-base font-medium'
</script>

<template>
  <div class="space-y-3">
    <header :ref="setHeader" class="pt-0.5">
      <h1 class="text-hero flex items-baseline gap-2">
        Dancers
        <span v-if="dancers.length" class="text-muted-foreground text-base font-medium tabular-nums">{{ dancers.length }}</span>
      </h1>
    </header>

    <label class="search-fill">
      <Search class="text-muted-foreground size-[1.125rem] shrink-0" stroke-width="2.4" />
      <input
        v-model="query"
        type="search"
        placeholder="Name or number"
        aria-label="Search dancers by name or number"
        autocomplete="off"
        enterkeyhint="search"
        class="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-[1.0625rem] outline-none"
      />
      <button
        v-if="query"
        type="button"
        class="press text-muted-foreground flex size-10 items-center justify-center rounded-full"
        aria-label="Clear search"
        @click="query = ''"
      >
        <X class="size-5" />
      </button>
    </label>

    <!-- At big text the sort pill drops to its own line rather than squeezing the words out. -->
    <div class="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
      <label v-if="anyFollowedHere" class="flex min-h-11 min-w-0 flex-auto items-center gap-2">
        <span id="only-my-dancers" class="text-callout min-w-0 flex-1 font-medium">Only my dancers</span>
        <Switch v-model="onlyMine" aria-labelledby="only-my-dancers" />
      </label>
      <button
        type="button"
        class="glass press-glass text-callout flex h-11 shrink-0 items-center gap-1.5 rounded-full pr-3 pl-3.5 font-semibold"
        :aria-label="`Sort by ${sortLabel}`"
        aria-haspopup="dialog"
        :aria-expanded="sortMenu.open"
        @click="sortMenu.show"
      >
        <ArrowDownUp class="text-primary size-4" />
        {{ sortLabel }}
        <ChevronDown class="text-muted-foreground size-4" />
      </button>
    </div>

    <Dialog
      :open="sortMenu.open"
      :morph="sortMenu"
      variant="dropdown"
      aria-label="Sort by"
      @close="sortMenu.hide()"
    >
      <div role="radiogroup" aria-labelledby="sort-by-label">
        <p id="sort-by-label" class="text-muted-foreground text-footnote px-3 pt-1.5 pb-1 font-medium">Sort by</p>
        <button
          v-for="s in SORTS"
          :key="s.key"
          type="button"
          role="radio"
          :aria-checked="sortBy === s.key"
          :class="MENU_ROW"
          @click="pick(s.key)"
        >
          <Check :class="['text-primary size-5 shrink-0', sortBy !== s.key && 'invisible']" stroke-width="2.5" />
          {{ s.label }}
        </button>
      </div>
    </Dialog>

    <div v-if="!loaded" class="space-y-2" aria-busy="true">
      <Skeleton v-for="i in 6" :key="i" class="h-14 w-full rounded-xl!" />
    </div>
    <EmptyState
      v-else-if="!dancers.length"
      :icon="Users"
      title="No dancers yet"
      description="The dancer list hasn’t been posted yet."
    />

    <!-- Filtering and sorting fade through, so the list doesn't jump. -->
    <Transition
      v-else
      mode="out-in"
      enter-active-class="transition-opacity duration-(--dur-quick) ease-standard"
      enter-from-class="opacity-0"
      leave-active-class="transition-opacity duration-(--dur-instant) ease-exit"
      leave-to-class="opacity-0"
    >
      <div :key="`${mineOnly}:${sortBy}`" class="section-breaks space-y-3">
        <EmptyState
          v-if="!sections.length && mineOnly"
          size="inline"
          :icon="Star"
          :title="followedCount ? 'No matches' : 'None of your favourites are here'"
          description="Turn off “Only my dancers” to see everyone, then tap the star next to your dancer."
        />
        <p v-else-if="!sections.length" class="text-muted-foreground py-6 text-center text-base">
          No dancer matches “{{ query }}”. Check the number on their card, or try part of their name.
        </p>

        <section v-for="s in sections" :key="s.key">
          <h2 :data-section="s.label" class="text-section">
            <button
              v-if="canCollapse"
              type="button"
              class="press focus-inset -mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center justify-between gap-2 rounded-xl px-2 text-left"
              :aria-expanded="!isClosed(s.key)"
              :aria-controls="`dancers-${s.key}`"
              @click="toggleClosed(s.key)"
            >
              <!-- A long name wraps rather than cuts: the age band at its end
                   is what tells the groups apart. The chevron stays with the last word. -->
              <span class="min-w-0 py-1">
                {{ s.label }}<span class="whitespace-nowrap">&nbsp;<ChevronDown
                  :class="[
                    'ease-snappy inline size-4 align-[-0.05em] transition-transform duration-(--dur-base) motion-reduce:transition-none',
                    isClosed(s.key) && '-rotate-90',
                  ]"
                /></span>
              </span>
              <span class="text-muted-foreground text-callout shrink-0 font-medium tabular-nums">{{ s.rows.length }}</span>
            </button>
            <span v-else class="flex items-baseline justify-between gap-2 py-2">
              <span class="min-w-0">{{ s.label }}</span>
              <span class="text-muted-foreground text-callout shrink-0 font-medium tabular-nums">{{ s.rows.length }}</span>
            </span>
          </h2>
          <!-- A group folds away and opens smoothly, as About's answers do,
               but quicker: the next heading slides up into your next tap. -->
          <div
            :id="`dancers-${s.key}`"
            :inert="isClosed(s.key)"
            :class="[
              'ease-snappy -mx-4 grid transition-[grid-template-rows,opacity] duration-(--dur-base) motion-reduce:transition-none',
              isClosed(s.key) ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr]',
            ]"
          >
            <div class="min-h-0 overflow-hidden">
              <!-- Off-screen sections skip rendering; their size estimate is exact
                   (rows × row height) so Back restores to the same dancer. -->
              <ul
                class="rows-engraved [--inset:4.5rem] [--inset-end:1rem] [content-visibility:auto]"
                :style="{ containIntrinsicSize: `auto calc(${s.rows.length} * 3.75rem)` }"
              >
                <li
                  v-for="d in s.rows"
                  :key="d.id"
                  class="relative isolate flex items-center gap-1 pr-2"
                  :style="following.isFollowing(d) ? following.paint(following.followedIn(d)) : undefined"
                >
                  <span v-if="following.isFollowing(d)" class="dancer-sash" aria-hidden="true" />
                  <RouterLink
                    :to="{ name: 'competition.dancer', params: { competitionId, dancerId: d.id } }"
                    class="press-row focus-inset flex min-h-15 min-w-0 flex-1 items-center gap-3 py-2 pl-4"
                  >
                    <NumberCard
                      :number="d.number"
                      size="xs"
                      :color="following.isFollowing(d) ? following.colorFor(following.followedIn(d)) : null"
                    />
                    <span class="min-w-0">
                      <span class="block text-base font-semibold break-words">{{ d.fullName }}</span>
                      <span class="text-muted-foreground block text-sm break-words">
                        {{
                          d.team
                            ? (sortBy === 'group' ? entryLine(d) : [d.group?.fullName, entryLine(d, { location: false })].filter(Boolean).join(' · '))
                            : sortBy === 'group'
                              ? [entryLine(d, { location: false }), dancerPlace(d.location, d.group)].filter(Boolean).join(' · ')
                              : d.group?.fullName
                        }}
                      </span>
                    </span>
                  </RouterLink>
                  <!-- A team isn't followed itself: following one of its dancers covers it. -->
                  <FollowButton v-if="!d.team" :dancer="d" />
                </li>
              </ul>
            </div>
          </div>
        </section>
      </div>
    </Transition>
  </div>
</template>
