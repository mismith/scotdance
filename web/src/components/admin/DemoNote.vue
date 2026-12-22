<script setup lang="ts">
import { FlaskConical } from '@lucide/vue'
import { confirm, toast } from '@/lib/admin/feedback'
import { forgetHistory } from '@/lib/admin/history'
import { forgetCompetition } from '@/lib/competitionData'
import { forgetCompetitionMeta } from '@/lib/competitionMeta'
import { DEMO_ID, restartDemo } from '@/lib/demo/store'

// On every page of the demo competition: what it is, and the way to start it
// again (lib/demo/store).

async function restart() {
  const ok = await confirm({
    title: 'Start again?',
    message: 'This puts the demo back to how it began. It also does that by itself each day.',
    confirmLabel: 'Start again',
  })
  if (!ok) return
  forgetHistory(DEMO_ID)
  restartDemo()
  forgetCompetition(DEMO_ID)
  forgetCompetitionMeta(DEMO_ID)
  toast('Started again')
}
</script>

<template>
  <div role="note" class="bg-foreground text-background flex min-h-12 items-center gap-3 rounded-2xl py-1.5 pr-2 pl-4 text-sm">
    <FlaskConical class="size-5 shrink-0" aria-hidden="true" />
    <p class="min-w-0 flex-1"><span class="font-semibold">Demo:</span> change anything. Only you can see it.</p>
    <button type="button" class="press min-h-11 shrink-0 rounded-full px-3 font-semibold" @click="restart">Start again</button>
  </div>
</template>
