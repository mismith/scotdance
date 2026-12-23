<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { ChevronRight, Trophy } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import DemoWelcome from '@/components/admin/DemoWelcome.vue'
import SectionNav from '@/components/admin/SectionNav.vue'
import SwitchField from '@/components/admin/SwitchField.vue'
import { useManagedCompetition } from '@/composables/admin/useManagedCompetition'
import SharedSheet from '@/components/admin/SharedSheet.vue'
import { provideSharedSheet } from '@/composables/admin/useSharedParts'
import { useSetup } from '@/composables/admin/useSetup'
import { useSidebar } from '@/composables/admin/useWide'
import { DEMO_ID, demoWelcomed } from '@/lib/demo/store'
import { formatLongDate } from '@/lib/format'
import { VISIBILITY, visibilityOf } from '@/lib/visibility'
import { planListed, planPublished } from '@shared/plans/details'

const m = useManagedCompetition()
// Linked (ADR 0007): Listed and published shared from the main one change there.
const { shared } = provideSharedSheet(m.competitionId)
const sidebar = useSidebar()
const { status, next, action, problems, today, carryOn } = useSetup()
const c = computed(() => m.competition.value)

const visibility = computed(() => {
  const v = VISIBILITY[visibilityOf(c.value ?? {})]
  // Nobody else ever sees the demo, whatever its switches say.
  return m.competitionId.value === DEMO_ID && c.value?.listed ? { ...v, line: `on a real competition, ${v.line}` } : v
})
const results = computed(() => ({ name: 'manage.results', params: { competitionId: m.competitionId.value } }))
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-8 p-4 pb-[calc(2rem+var(--safe-bottom))]">
    <DemoWelcome v-if="m.competitionId.value === DEMO_ID && !demoWelcomed" />
    <header class="space-y-1">
      <h1 class="text-display">{{ c?.name || 'Untitled competition' }}</h1>
      <p class="text-muted-foreground text-callout font-medium">{{ c?.date ? formatLongDate(c.date) : 'No date yet' }}</p>
      <!-- On the day, the line under the name is the way into results
           entry, at the dance to carry on with, then who can see it. -->
      <RouterLink
        v-if="today"
        :to="carryOn?.to ?? results"
        class="press-row focus-inset -mx-2 flex min-h-12 items-center gap-3 rounded-xl px-2 py-1"
      >
        <Trophy class="text-live size-6 shrink-0" stroke-width="1.75" aria-hidden="true" />
        <span class="min-w-0 flex-1">
          <span class="text-primary block text-base font-semibold">Enter results</span>
          <span class="text-muted-foreground block truncate text-sm">{{ carryOn ? `Carry on: ${carryOn.label}` : 'Everything’s entered so far' }}</span>
        </span>
        <ChevronRight class="text-muted-foreground size-5 shrink-0" />
      </RouterLink>
      <p class="text-muted-foreground flex items-start gap-1.5 text-base">
        <component :is="visibility.icon" class="mt-1 size-4 shrink-0" aria-hidden="true" />
        <span><span class="text-foreground font-semibold">{{ visibility.label }}:</span> {{ visibility.line }}</span>
      </p>
    </header>

    <!-- (Shared from the main one: each switch carries the lock.) -->
    <section class="rows-engraved [&>*]:py-1.5">
      <SwitchField
        :model-value="!!c?.listed"
        label="Listed"
        description="Shows in the competitions list with its date, venue and judges."
        :shared="shared('visibility') ? 'visibility' : undefined"
        :save="(on) => m.writePlan(planListed(on))"
      />
      <SwitchField
        :model-value="!!c?.published"
        label="Published"
        description="Also shows dancers, the schedule and results."
        :shared="shared('visibility') ? 'visibility' : undefined"
        :save="(on) => m.writePlan(planPublished(on))"
      />
    </section>

    <!-- With the steps in the sidebar, the Overview says what's next and what needs fixing instead. -->
    <template v-if="sidebar">
      <!-- (On the day, results entry is already the line under the name.) -->
      <section v-if="next && !(today && next.id === 'results')" class="space-y-3">
        <h2 class="text-heading">Up next</h2>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
          <component :is="next.icon" class="text-primary size-6 shrink-0" stroke-width="1.75" aria-hidden="true" />
          <span class="min-w-0 flex-1">
            <span class="block text-base font-semibold">{{ next.title }}</span>
            <span class="text-muted-foreground block text-sm">{{ status[next.id]?.detail ?? next.blurb }}</span>
          </span>
          <Button variant="primary" :to="action(next.id).to">{{ action(next.id).label }}</Button>
        </div>
      </section>

      <section v-if="problems.length" class="space-y-3">
        <h2 class="text-heading">To fix</h2>
        <ul class="rows-engraved -mx-4 [--inset:2.125rem] [--inset-end:1rem]">
          <li v-for="p in problems" :key="p.id">
            <RouterLink :to="p.to" class="press-row focus-inset flex min-h-14 items-center gap-3 py-2 pr-3 pl-4">
              <!-- Caution tape: unfinished, not broken. -->
              <span
                aria-hidden="true"
                class="h-8 w-1.5 shrink-0 rounded-full bg-[repeating-linear-gradient(135deg,var(--next-foreground)_0_3px,var(--next)_3px_6px)]"
              />
              <span class="min-w-0 flex-1 text-base font-medium">{{ p.text }}</span>
              <span class="text-primary text-sm font-semibold">Fix</span>
              <ChevronRight class="text-muted-foreground size-5 shrink-0" />
            </RouterLink>
          </li>
        </ul>
      </section>

      <p v-if="!next && !problems.length" class="text-muted-foreground text-base">Every step is done.</p>
    </template>

    <section v-else class="space-y-3">
      <h2 class="text-heading">Step by step</h2>
      <SectionNav />
    </section>

    <p class="text-muted-foreground text-sm">
      Used to the old app?
      <RouterLink :to="{ name: 'about', hash: '#faq-organisers-moved' }" class="text-primary font-semibold">See what’s moved</RouterLink>
    </p>
    <SharedSheet />
  </div>
</template>
