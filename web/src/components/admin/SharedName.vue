<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { httpsCallable } from 'firebase/functions'
import { ArrowLeftRight, Users } from '@lucide/vue'
import DateTile from '@/components/DateTile.vue'
import EmptyState from '@/components/EmptyState.vue'
import Skeleton from '@/components/Skeleton.vue'
import SectionHeader from '@/components/admin/SectionHeader.vue'
import Button from '@/components/ui/Button.vue'
import { functions } from '@/firebase'
import { toast } from '@/lib/admin/feedback'
import { canEdit, friendlyError, write } from '@/lib/admin/write'

// Who's who under one name: a list for each dancer, sorted by who else was
// dancing (functions/src/namesakes.ts) from the competitions someone marked.
// Move any that are wrong, then approve. Everything stays as it was until
// then, and moving every competition back to one dancer joins them up again.

const props = defineProps<{ dancerId: string }>()

// As reviewNamesakes returns it.
interface Outing {
  entries: string[]
  competitionId: string
  competition: string
  date: string
  place: string
  from: string
  groups: string[]
  number: number | null
  person: string
  proposed: string
  marked: boolean
}
interface Review {
  name: string
  people: Array<{ id: string; followers: number }>
  outings: Outing[]
}
const NEW = 'new'
const router = useRouter()

const review = ref<Review | null>(null)
const error = ref<string | null>(null)
/** Whose each outing is, as it stands on this page. */
const whose = ref<string[]>([])
const extra = ref(false)
/** The new one keeps this profile (and its followers), and the rest get a new one. */
const swap = ref(false)
async function load() {
  error.value = null
  try {
    const { data } = await httpsCallable<unknown, Review>(functions, 'reviewNamesakes', { timeout: 120_000 })({ dancerId: props.dancerId })
    review.value = data
    whose.value = data.outings.map((o) => o.proposed)
  } catch (e) {
    error.value = friendlyError(e)
  }
}
void load()

const first = computed(() => review.value?.name.split(' ')[0] ?? '')
const isSplit = computed(() => (review.value?.people.length ?? 0) > 1)
const marked = computed(() => review.value?.outings.some((o) => o.marked) ?? false)

/** Where most of a list's entries are from. */
function town(outings: Outing[]): string {
  const counts = new Map<string, number>()
  for (const o of outings) if (o.from) counts.set(o.from, (counts.get(o.from) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
}
const lists = computed(() => {
  const r = review.value
  if (!r) return []
  const ids = [...r.people.map((p) => p.id), ...(!isSplit.value || extra.value ? [NEW] : [])]
  return ids.map((id, i) => {
    const outings = r.outings.flatMap((o, index) => (whose.value[index] === id ? [{ ...o, index }] : []))
    return { id, label: `${first.value} ${i + 1}`, town: town(outings), outings, followers: r.people.find((p) => p.id === id)?.followers ?? 0 }
  })
})
const others = (id: string) => lists.value.filter((l) => l.id !== id)
const move = (index: number, to: string) => (whose.value = whose.value.map((id, i) => (i === index ? to : id)))

const followersText = (n: number) => (n === 1 ? '1 follower' : `${n} followers`)
function note(l: { id: string; followers: number }): string {
  if (isSplit.value) return l.id === NEW ? 'Gets a new profile' : followersText(l.followers)
  const keeps = (l.id === NEW) === swap.value
  return keeps ? `Keeps this profile and its ${followersText(review.value!.people[0].followers)}` : 'Gets a new profile'
}

const empty = computed(() => lists.value.some((l) => !l.outings.length))
const changed = computed(() => review.value?.outings.some((o, i) => o.person !== whose.value[i]) ?? false)
// Splitting needs someone on each side; a split name with an empty list joins up again.
const ready = computed(() => changed.value && (isSplit.value || !empty.value))
const action = computed(() => (!isSplit.value ? 'Split' : lists.value.filter((l) => l.outings.length).length === 1 ? 'Join up again' : 'Save'))

const busy = ref<'approve' | 'dismiss' | null>(null)
async function approve() {
  if (busy.value || !ready.value || !canEdit.value) return
  busy.value = 'approve'
  try {
    const entries = Object.fromEntries(review.value!.outings.flatMap((o, i) => o.entries.map((key) => [key, whose.value[i]])))
    await httpsCallable(functions, 'sortNamesakes', { timeout: 540_000 })({ dancerId: props.dancerId, entries, swap: swap.value })
    toast(action.value === 'Split' ? `${review.value!.name} is two dancers now` : 'Saved')
    void router.push({ name: 'admin.shared' })
  } catch (e) {
    toast(friendlyError(e), { tone: 'error' })
    // It may have got part way: show it as it is.
    void load()
  } finally {
    busy.value = null
  }
}
async function dismiss() {
  if (busy.value) return
  busy.value = 'dismiss'
  try {
    await write(Object.fromEntries(review.value!.people.map((p) => [`dancers:mixups/${p.id}`, null])))
    toast('Left as is')
    void router.push({ name: 'admin.shared' })
  } catch (e) {
    toast(friendlyError(e), { tone: 'error' })
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <div class="max-w-3xl space-y-8 p-4 pb-[calc(3rem+var(--safe-bottom))]">
    <SectionHeader
      :title="review?.name ?? 'Shared names'"
      description="Sorted by who else was dancing: rivals tend to stay the same for years. Move any that are wrong. Nothing changes until you save."
    />
    <EmptyState v-if="error" size="inline" :icon="Users" title="Couldn’t open this name" :description="error">
      <Button variant="primary" @click="load">Try again</Button>
    </EmptyState>
    <div v-else-if="!review" class="space-y-2" aria-busy="true"><Skeleton v-for="i in 5" :key="i" class="h-16 w-full rounded-xl!" /></div>
    <template v-else>
      <section v-for="l in lists" :key="l.id" class="space-y-2" :aria-label="l.label">
        <div class="flex items-center gap-3">
          <div class="min-w-0 flex-1">
            <h2 class="text-heading">
              <RouterLink v-if="l.id !== NEW" :to="{ name: 'dancer.info', params: { dancerId: l.id } }" class="text-primary">{{ l.label }}</RouterLink>
              <template v-else>{{ l.label }}</template>
            </h2>
            <p class="text-muted-foreground text-sm">{{ [l.town, l.outings.length === 1 ? '1 competition' : `${l.outings.length} competitions`, note(l)].filter(Boolean).join(' · ') }}</p>
          </div>
          <Button v-if="!isSplit && (l.id === NEW) !== swap && l.outings.length" size="sm" variant="plain" @click="swap = !swap">Keep it with {{ l.label }}</Button>
        </div>
        <p v-if="!l.outings.length" class="text-muted-foreground text-base">{{ l.id === NEW ? 'Move one here to start.' : 'Save like this to join them up again.' }}</p>
        <ul v-else class="rows-engraved -mx-4 [--inset:4.5rem] [--inset-end:1rem]">
          <li v-for="o in l.outings" :key="o.entries[0]" class="flex min-h-16 items-center gap-3 py-2.5 pr-3 pl-4">
            <DateTile :date="o.date" below="year" :today="false" />
            <span class="min-w-0 flex-1">
              <RouterLink
                :to="{ name: 'competition.dancer', params: { competitionId: o.competitionId, dancerId: o.entries[0].split(':')[1] } }"
                class="line-clamp-2 text-base leading-snug font-semibold"
                >{{ o.competition }}</RouterLink
              >
              <span class="text-muted-foreground block text-sm">{{ [o.from ? `From ${o.from}` : null, o.place ? `at ${o.place}` : null].filter(Boolean).join(', ') }}</span>
              <span v-if="o.groups.length" class="text-muted-foreground block text-sm">{{ o.groups.join(', ') }}</span>
              <span v-if="o.marked" class="bg-next text-next-foreground mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold">Marked “Not my {{ first }}”</span>
            </span>
            <Button v-if="others(l.id).length === 1" size="sm" variant="plain" :aria-label="`Move ${o.competition} to ${others(l.id)[0].label}`" @click="move(o.index, others(l.id)[0].id)">
              <ArrowLeftRight aria-hidden="true" /> Move
            </Button>
            <select v-else :aria-label="`Move ${o.competition}`" :value="l.id" class="field h-11 shrink-0 rounded-xl px-3 text-base" @change="move(o.index, ($event.target as HTMLSelectElement).value)">
              <option v-for="to in lists" :key="to.id" :value="to.id">{{ to.label }}</option>
            </select>
          </li>
        </ul>
      </section>

      <div class="frosted-paper sticky bottom-0 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3">
        <Button v-if="isSplit && !extra" variant="plain" class="mr-auto -ml-2" @click="extra = true">Another {{ first }}</Button>
        <Button v-if="marked" :busy="busy === 'dismiss'" :disabled="!canEdit" @click="dismiss">Leave as is</Button>
        <Button variant="primary" :busy="busy === 'approve'" :disabled="!ready || !canEdit" @click="approve">{{ action }}</Button>
      </div>
    </template>
  </div>
</template>
