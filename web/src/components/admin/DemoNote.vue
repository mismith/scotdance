<script setup lang="ts">
import { FlaskConical } from '@lucide/vue'
import { watch } from 'vue'
import { confirm, toast } from '@/lib/admin/feedback'
import { forgetHistory } from '@/lib/admin/history'
import { forgetCompetition } from '@/lib/competitionData'
import { forgetCompetitionMeta } from '@/lib/competitionMeta'
import { DEMO_ID, nameDemoAfter, restartDemo } from '@/lib/demo/store'
import { useAuthStore } from '@/stores/auth'
import { useMeStore } from '@/stores/me'

// On every page of the demo competition: what it is, and the way to start it
// again (lib/demo/store).

// It's called after whoever's signed in, once that's known.
const auth = useAuthStore()
const me = useMeStore()
watch(
  () => (auth.authReady && (!auth.uid || me.record || me.displayName) ? me.displayName : undefined),
  (name) => {
    if (name === undefined) return
    nameDemoAfter(name)
    forgetCompetitionMeta(DEMO_ID)
  },
  { immediate: true },
)

watch(() => me.record, me.noteDemo, { immediate: true })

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
  <!-- With no room for a whole sentence beside it (big text), Start again goes underneath. -->
  <div role="note" class="bg-foreground text-background flex min-h-12 flex-wrap items-center gap-x-3 rounded-2xl py-1.5 pr-2 pl-4 text-sm">
    <div class="flex min-w-0 flex-1 basis-[11.5rem] items-center gap-3">
      <FlaskConical class="size-5 shrink-0" aria-hidden="true" />
      <!-- It wraps between the sentences, not inside one. -->
      <p class="min-w-0 flex-1">
        <span class="inline-block"><span class="font-semibold">Demo:</span> change anything.</span>{{ ' ' }}
        <span class="inline-block">Only you can see it.</span>
      </p>
    </div>
    <button type="button" class="press ml-auto min-h-11 shrink-0 rounded-full px-3 font-semibold" @click="restart">Start again</button>
  </div>
</template>
