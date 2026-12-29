<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { ChevronRight } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import DemoOnly from '@/components/admin/DemoOnly.vue'
import DemoWelcome from '@/components/admin/DemoWelcome.vue'
import PublishTimeSheet from '@/components/admin/PublishTimeSheet.vue'
import SectionNav from '@/components/admin/SectionNav.vue'
import SwitchField from '@/components/admin/SwitchField.vue'
import { useManagedCompetition } from '@/composables/admin/useManagedCompetition'
import { usePublishCheck } from '@/composables/admin/usePublishCheck'
import SharedSheet from '@/components/admin/SharedSheet.vue'
import { provideSharedSheet } from '@/composables/admin/useSharedParts'
import { useSetup } from '@/composables/admin/useSetup'
import { useSidebar } from '@/composables/admin/useWide'
import { DEMO_ID, demoWelcomed } from '@/lib/demo/store'
import { competitionPhase } from '@/lib/dancerDay'
import { formatLongDate } from '@/lib/format'
import { useMorph } from '@/lib/morph'
import { publishTimeOf, publishTimeText } from '@/lib/publishTime'
import { VISIBILITY, visibilityOf } from '@/lib/visibility'
import { planListed, planPublished } from '@shared/plans/details'
import type { Plan } from '@shared/plans/types'

const m = useManagedCompetition()
const okToPublish = usePublishCheck()
// Linked (ADR 0007): Listed and published shared from the main one change there.
const { shared } = provideSharedSheet(m.competitionId)
const sidebar = useSidebar()
const { status, next, action, problems, today, carryOn } = useSetup()
const c = computed(() => m.competition.value)

const visibility = computed(() => VISIBILITY[visibilityOf(c.value ?? {})])
const demo = computed(() => m.competitionId.value === DEMO_ID)

// It can publish itself at a time they pick (ADR 0024), until it's published
// or over.
const timeSheet = useMorph()
const publishLine = computed(() => {
  if (!c.value?.listed || c.value.published || competitionPhase(c.value.date) === 'after') return undefined
  const clock = publishTimeOf(c.value)
  return clock ? `Turns on ${publishTimeText(clock, true)}` : 'Pick a time to publish'
})
/** Publishing or unlisting by hand takes its time off. (The server does too, for the old apps.) */
async function saveVisibility(p: Plan) {
  const timed = c.value?.publishTime
  await m.writePlan(p)
  if (timed) await m.writeInfo({ publishTime: null, publishZone: null }, null).catch(() => {})
}
const detail = computed(() => {
  if (!next.value) return ''
  if (next.value.id === 'results' && today.value && carryOn.value) return `Carry on: ${carryOn.value.label}`
  return status.value[next.value.id]?.detail ?? next.value.blurb
})
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-8 p-4 pb-[calc(2rem+var(--safe-bottom))]">
    <DemoWelcome v-if="demo && !demoWelcomed" :results-to="action('results').to" />
    <header class="space-y-1">
      <h1 class="text-display">{{ c?.name || 'Untitled competition' }}</h1>
      <p class="text-muted-foreground text-callout font-medium">{{ c?.date ? formatLongDate(c.date) : 'No date yet' }}</p>
      <p class="text-muted-foreground flex items-start gap-1.5 text-base">
        <component :is="visibility.icon" class="mt-1 size-4 shrink-0" aria-hidden="true" />
        <span><span class="text-foreground font-semibold">{{ visibility.label }}:</span>{{ ' ' }}
          <!-- Nobody else ever sees the demo, whatever its switches say. -->
          <DemoOnly v-if="demo && c?.listed">on a real competition, {{ visibility.line }}</DemoOnly>
          <template v-else>{{ visibility.line }}</template>
        </span>
      </p>
    </header>

    <!-- (Shared from the main one: each switch carries the lock.) -->
    <section class="rows-engraved [&>*]:py-1.5">
      <SwitchField
        :model-value="!!c?.listed"
        label="Listed"
        description="Shows in the competitions list with its date, venue, and judges."
        :shared="shared('visibility') ? 'visibility' : undefined"
        :save="(on) => saveVisibility(planListed(on))"
      />
      <SwitchField
        :model-value="!!c?.published"
        label="Published"
        description="Also shows dancers, the schedule, and results."
        :shared="shared('visibility') ? 'visibility' : undefined"
        :more="publishLine"
        :save="async (on) => (await okToPublish(on)) && saveVisibility(planPublished(on))"
        @more="timeSheet.show($event)"
      />
    </section>

    <!-- What to do now: on the day, the next result to enter. (On phones the
         steps below carry the button for anything else that's next.) -->
    <section v-if="next && (sidebar || next.id === 'results')" class="space-y-3">
      <h2 class="text-heading">Up next</h2>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
        <component :is="next.icon" class="text-primary size-6 shrink-0" stroke-width="1.75" aria-hidden="true" />
        <span class="min-w-0 flex-1 basis-48">
          <span class="block text-base font-semibold">{{ next.title }}</span>
          <span class="text-muted-foreground block text-sm">{{ detail }}</span>
        </span>
        <Button variant="primary" class="max-sm:w-full" :to="action(next.id).to">{{ action(next.id).label }}</Button>
      </div>
    </section>

    <!-- With the steps in the sidebar, the Overview says what needs fixing instead. -->
    <template v-if="sidebar">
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
    <PublishTimeSheet :morph="timeSheet" />
  </div>
</template>
