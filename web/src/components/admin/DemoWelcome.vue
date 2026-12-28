<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import { CalendarClock, ChevronRight, FlaskConical, Trophy, Users } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import { useManagedCompetition } from '@/composables/admin/useManagedCompetition'
import { useCrisp } from '@/composables/useCrisp'
import { demoWelcomed } from '@/lib/demo/store'

// The first time someone opens the demo on this device: what it is, three
// things to try and where to get help. It's on Manage's front page in place
// of the strip (DemoNote), which takes over once they've got it, or tried one.
const props = defineProps<{
  /** Where results entry carries on (useSetup). */
  resultsTo: RouteLocationRaw
}>()

const crisp = useCrisp()
const m = useManagedCompetition()
const section = (name: string) => ({ name, params: { competitionId: m.competitionId.value } })
// Rows on a phone, buttons in a line with more room. The chevron says each
// one goes somewhere, which Got it doesn't.
const tries = computed(() => [
  { icon: Trophy, label: 'Enter the next result', to: props.resultsTo },
  { icon: Users, label: 'Add a dancer', to: section('manage.dancers') },
  { icon: CalendarClock, label: 'Move a dance on the schedule', to: section('manage.schedule') },
])
</script>

<template>
  <section aria-labelledby="demo-welcome" class="space-y-4">
    <h2 id="demo-welcome" class="text-title flex items-center gap-3"><FlaskConical class="text-demo size-6 shrink-0" aria-hidden="true" />Welcome to the demo</h2>
    <p class="text-base">This is a made-up competition, halfway through its day. You can’t break anything: only you can see it, and it starts afresh each day.</p>
    <ul class="rows-engraved -mx-4 [--inset-end:1rem] [--inset:3.25rem] sm:mx-0 sm:flex sm:flex-wrap sm:gap-2 sm:*:bg-none">
      <li v-for="t in tries" :key="t.label">
        <RouterLink
          :to="t.to"
          class="press-row focus-inset sm:button-fill flex min-h-13 items-center gap-3 py-2 pr-3 pl-4 text-base font-medium sm:text-callout sm:min-h-11 sm:gap-2 sm:py-0 sm:pr-2.5 sm:pl-3.5 sm:font-semibold sm:[--row-radius:9999px]"
          @click="demoWelcomed = true"
        >
          <component :is="t.icon" class="text-demo size-6 shrink-0 sm:size-5" stroke-width="1.75" aria-hidden="true" />
          <span class="min-w-0 flex-1">{{ t.label }}</span>
          <ChevronRight class="text-muted-foreground size-5 shrink-0 sm:size-4" aria-hidden="true" />
        </RouterLink>
      </li>
    </ul>
    <div class="flex flex-wrap items-center gap-x-5 gap-y-1">
      <Button @click="demoWelcomed = true">Got it</Button>
      <button type="button" class="text-primary text-callout min-h-11 font-semibold" @click="crisp.open()">Help &amp; feedback</button>
    </div>
    <span aria-hidden="true" class="rule-demo mt-6 block" />
  </section>
</template>
