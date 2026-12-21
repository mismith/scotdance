<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { get, onValue } from 'firebase/database'
import { ChevronRight, Users } from '@lucide/vue'
import EmptyState from '@/components/EmptyState.vue'
import Skeleton from '@/components/Skeleton.vue'
import SectionHeader from '@/components/admin/SectionHeader.vue'
import SharedName from '@/components/admin/SharedName.vue'
import { dataRef } from '@/firebase'
import { formatShortDate } from '@/lib/format'
import type { IndexEntry } from '@/lib/entityIndex'

// Two dancers who share a name (ADR 0021): profiles someone following says
// have someone else on them, waiting to be sorted out, then the names already
// split, to move an entry that landed on the wrong one.

const route = useRoute()
const dancerId = computed(() => String(route.params.dancerId ?? ''))

const mixups = ref<Record<string, Record<string, Record<string, number>>> | null>(null)
const split = ref<Record<string, IndexEntry> | null>(null)
/** Null once their last competition is gone: nothing left to sort out. */
const names = reactive<Record<string, string | null>>({})
async function nameOf(id: string) {
  if (id in names) return
  names[id] = ''
  // The row says it can't tell whose it is.
  names[id] = await get(dataRef(`dancers/${id}/name`)).then((s) => s.val() as string | null, () => '')
}
// Only while the list is what's shown, so it's read again after one is sorted
// out (the split is written before the new profiles are).
watch(dancerId, (open, _, onCleanup) => {
  if (open) return
  const offMixups = onValue(
    dataRef('dancers:mixups'),
    (snap) => {
      mixups.value = snap.val() ?? {}
      for (const id of Object.keys(mixups.value!)) void nameOf(id)
    },
    () => (mixups.value = {}),
  )
  const offSplit = onValue(
    dataRef('dancers:split'),
    async (snap) => {
      const keys = Object.keys(snap.val() ?? {}).sort()
      const entries = await Promise.all(keys.map((key) => get(dataRef(`dancers:index/${key}`)).then((s) => s.val() as IndexEntry | null, () => null)))
      split.value = Object.fromEntries(keys.flatMap((key, i) => (entries[i] ? [[key, entries[i]!]] : [])))
    },
    () => (split.value = {}),
  )
  onCleanup(() => {
    offMixups()
    offSplit()
  })
}, { immediate: true })

const waiting = computed(() =>
  Object.entries(mixups.value ?? {})
    .filter(([id]) => names[id] !== null)
    .map(([id, byPerson]) => {
      const marks = Object.values(byPerson)
      return { id, people: marks.length, at: Math.max(...marks.flatMap((m) => Object.values(m))) }
    })
    .sort((a, b) => b.at - a.at),
)
const said = (n: number) => (n === 1 ? '1 person' : `${n} people`)
const towns = (e: IndexEntry) => Object.values(e.people ?? {}).map((p) => p.location || 'No town').join(' · ')
</script>

<template>
  <SharedName v-if="dancerId" :key="dancerId" :dancer-id="dancerId" />
  <div v-else class="max-w-3xl space-y-8 p-4 pb-[calc(3rem+var(--safe-bottom))]">
    <SectionHeader title="Shared names" description="Dancers with the same name start out on one profile. Someone following one says “Not my Isla”, and you sort out who’s who." />

    <section class="space-y-3">
      <h2 class="text-heading">Waiting <span v-if="waiting.length" class="text-muted-foreground text-base font-medium tabular-nums">{{ waiting.length }}</span></h2>
      <div v-if="!mixups" class="space-y-2"><Skeleton v-for="i in 2" :key="i" class="h-16 w-full rounded-xl!" /></div>
      <EmptyState v-else-if="!waiting.length" :icon="Users" size="inline" title="Nothing waiting" description="Profiles with someone else’s competitions on them show up here, and in an email." />
      <ul v-else class="rows-engraved -mx-4 [--inset:1rem] [--inset-end:1rem]">
        <li v-for="w in waiting" :key="w.id">
          <RouterLink :to="{ name: 'admin.shared', params: { dancerId: w.id } }" class="press-row focus-inset flex min-h-16 items-center gap-3 py-2.5 pr-3 pl-4">
            <span class="min-w-0 flex-1">
              <span class="block truncate text-base font-semibold">{{ names[w.id] || 'A dancer' }}</span>
              <span class="text-muted-foreground block text-sm">{{ said(w.people) }} · {{ formatShortDate(w.at) }}</span>
            </span>
            <ChevronRight class="text-muted-foreground size-5 shrink-0" aria-hidden="true" />
          </RouterLink>
        </li>
      </ul>
    </section>

    <section v-if="split && Object.keys(split).length" class="space-y-3">
      <h2 class="text-heading">Split <span class="text-muted-foreground text-base font-medium tabular-nums">{{ Object.keys(split).length }}</span></h2>
      <ul class="rows-engraved -mx-4 [--inset:1rem] [--inset-end:1rem]">
        <li v-for="(e, key) in split" :key="key">
          <RouterLink :to="{ name: 'admin.shared', params: { dancerId: e.id } }" class="press-row focus-inset flex min-h-16 items-center gap-3 py-2.5 pr-3 pl-4">
            <span class="min-w-0 flex-1">
              <span class="block truncate text-base font-semibold">{{ e.name || key }}</span>
              <span class="text-muted-foreground block truncate text-sm">{{ towns(e) }}</span>
            </span>
            <ChevronRight class="text-muted-foreground size-5 shrink-0" aria-hidden="true" />
          </RouterLink>
        </li>
      </ul>
    </section>
  </div>
</template>
