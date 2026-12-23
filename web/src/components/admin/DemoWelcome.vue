<script setup lang="ts">
import { Eye, FlaskConical, LifeBuoy, Pencil } from '@lucide/vue'
import { useCrisp } from '@/composables/useCrisp'
import { demoWelcomed } from '@/lib/demo/store'

// The first time someone opens the demo on this device: what it is, what to
// try and where to get help. It's on Manage's front page in place of the
// strip (DemoNote), which takes over once they've got it.
const crisp = useCrisp()
</script>

<template>
  <section aria-labelledby="demo-welcome" class="bg-foreground text-background space-y-3 rounded-2xl p-4 text-sm [&_svg]:size-5 [&_svg]:shrink-0">
    <h2 id="demo-welcome" class="flex items-center gap-3 text-lg font-bold"><FlaskConical aria-hidden="true" />Welcome to the demo</h2>
    <p>This is a made-up competition, halfway through its day. You can’t break anything: only you can see it, and it starts afresh each day.</p>
    <ul class="space-y-2 [&>li]:flex [&>li]:gap-3">
      <li><Pencil aria-hidden="true" /><span>Have a go: enter the next result, add a dancer or move a dance on the schedule.</span></li>
      <li><Eye aria-hidden="true" /><span>The eye at the top shows it as everyone else would see it.</span></li>
      <li>
        <LifeBuoy aria-hidden="true" />
        <span>
          Stuck, or just wondering?
          <button type="button" class="font-semibold underline underline-offset-2" @click="crisp.open()">Help &amp; feedback</button>
          gets you a real person.
        </span>
      </li>
    </ul>
    <button type="button" class="press bg-background text-foreground min-h-11 rounded-full px-5 font-semibold" @click="demoWelcomed = true">Got it</button>
  </section>
</template>
