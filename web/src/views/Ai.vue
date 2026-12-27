<script setup lang="ts">
// How ScotDance.app uses AI, for everyone first: as a tool to build it, with none in the app. Connecting an AI
// assistant (ADR 0018) is only for organisers who already use one, so it's folded away under their own section. It is
// also the documentation link the AI app directories ask for: a link to any part of it (#organisers, #help) opens it.
import LogoMark from '@/components/LogoMark.vue'
import AppBar from '@/components/nav/AppBar.vue'
import Button from '@/components/ui/Button.vue'
import { useCrisp } from '@/composables/useCrisp'
import { assistantAddress } from '@/lib/assistants'
import { smooth } from '@/lib/motion'
import { whenLanded } from '@/lib/pageTransition'
import { Check, ChevronDown, ClipboardList, Copy, FileSpreadsheet, Hammer, History, Image, Megaphone, Shuffle, Smartphone, Trophy, Users } from '@lucide/vue'
import { nextTick, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

const crisp = useCrisp()
const address = assistantAddress()
const link = 'hover:text-foreground underline underline-offset-4'

const uses = [
  {
    icon: Hammer,
    title: 'It’s a tool for building the app',
    body: 'ScotDance.app is run by one volunteer, and AI helps with writing and checking the code. What gets built, and how it should work, is decided by a person who’s part of a Highland dance family.',
  },
  {
    icon: Users,
    title: 'It’s not there to replace anyone',
    body: 'Highland dancing is its people: the dancers, teachers, judges, pipers, and organisers. The app is here to support them, and if you ask for help, a real person answers.',
  },
  {
    icon: Smartphone,
    title: 'There’s no AI in the app',
    body: 'No chatbots, no AI summaries, no predictions. The dancers, schedules, and results you see come from each competition’s own organisers.',
  },
]

// Each is a real job: the assistant reads the paper, ScotDance.app gets the data (functionsMcpExamples.test.ts plays them)
const ideas = [
  {
    icon: Image,
    ask: '“Here’s a photo of the scrutineer’s sheet. Enter the Premier 14 & Under 16 results.”',
    does: 'Reads every placing off the photo, reads them back to you, then posts them.',
  },
  {
    icon: Shuffle,
    ask: '“Draw every age group at random. Keep the reels in number order.”',
    does: 'A fresh dancing order for every dance in every age group, in one go.',
  },
  {
    icon: FileSpreadsheet,
    ask: '“Here are this year’s entries” (a spreadsheet, PDF, or photo of the forms)',
    does: 'Turns it into an entry list you check and import, numbers and age groups included.',
  },
  {
    icon: ClipboardList,
    ask: '“Set up the age groups and dances from last year’s program.”',
    does: 'Categories, age bands, steps, and trophies, read from the PDF and saved in order.',
  },
  {
    icon: Trophy,
    ask: '“Who’s still missing results, and which age groups have no callbacks yet?”',
    does: 'Checks every age group and dance so nothing is missed before the awards.',
  },
  {
    icon: Megaphone,
    ask: '“Add our competition from this poster.”',
    does: 'Date, venue, and organisation read off the flyer and sent to ScotDance.app.',
  },
]

const copied = ref(false)
async function copy() {
  try {
    await navigator.clipboard.writeText(address)
    copied.value = true
    setTimeout(() => (copied.value = false), 1600)
  } catch {
    /* clipboard blocked: the address is on screen to select */
  }
}

const route = useRoute()
const parts = ['#organisers', '#connect', '#ask', '#does', '#review', '#help']
// Open from the first paint for a link to a part of it: still unfolding, there'd be nowhere to scroll to yet.
const open = ref(parts.includes(route.hash))
async function applyHash(hash: string) {
  if (!parts.includes(hash)) return
  open.value = true
  await whenLanded()
  await nextTick()
  document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: smooth(), block: 'start' })
}
onMounted(() => applyHash(route.hash))
watch(() => route.hash, applyHash)
</script>

<template>
  <div class="flex flex-1 flex-col pb-[calc(var(--chrome-bottom)+1.5rem)]">
    <AppBar title="How ScotDance.app uses AI" :fallback="{ to: { name: 'home' }, label: 'Home' }" />

    <main class="mx-auto w-full max-w-3xl space-y-8 px-4 pt-[calc(var(--chrome-top)+0.5rem)]">
      <header class="brand-panel rounded-3xl p-5">
        <LogoMark class="size-16" />
        <h1 class="text-display mt-3 text-[1.5625rem] text-balance">How ScotDance.app uses AI</h1>
        <p class="mt-2 text-base font-medium">As a tool to help build it. There’s none in the app itself.</p>
      </header>

      <ul class="rows-engraved -mx-4 [--inset:4.5rem] [--inset-end:1rem]">
        <li v-for="use in uses" :key="use.title" class="flex items-start gap-4 px-4 py-3">
          <span class="bg-blue-paper flex size-11 shrink-0 items-center justify-center rounded-full" aria-hidden="true">
            <component :is="use.icon" class="text-primary size-5" />
          </span>
          <span>
            <span class="block text-base font-semibold">{{ use.title }}</span>
            <span class="text-muted-foreground text-callout">{{ use.body }}</span>
          </span>
        </li>
      </ul>

      <section id="organisers" class="scroll-mt-[calc(var(--chrome-top)+1rem)] space-y-3">
        <h2 class="text-section">For organisers</h2>
        <p class="text-base">
          <span class="font-semibold">Already use AI for the busywork?</span>
          If you have Claude or ChatGPT, you can connect it to the competitions you run, and update them by chatting with
          it. It’s completely optional: everything works without it.
        </p>
        <!-- Said to everyone, not folded away: it's the one way an AI ever sees dancers' details. -->
        <p class="text-muted-foreground text-callout">
          A connected assistant sees only what that organiser can, including dancers’ names and results.
          <RouterLink :to="{ name: 'policies', hash: '#ai' }" :class="link">Privacy</RouterLink>
        </p>
        <Button variant="tonal" :aria-expanded="open" aria-controls="organisers-more" @click="open = !open">
          {{ open ? 'Show less' : 'See how it works' }}
          <ChevronDown
            :class="[
              'transition-transform duration-(--dur-slow) ease-snappy motion-reduce:transition-none',
              open && 'rotate-180',
            ]"
          />
        </Button>

        <div
          id="organisers-more"
          :inert="!open"
          :class="[
            'grid transition-[grid-template-rows,opacity] duration-(--dur-slow) ease-snappy motion-reduce:transition-none',
            open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0',
          ]"
        >
          <!-- Clipped for the fold, but out to the page's edges, where the rows inside run to. -->
          <div class="-mx-4 overflow-hidden px-4">
            <div class="space-y-8 pt-3">
              <section id="connect" class="scroll-mt-[calc(var(--chrome-top)+1rem)] space-y-3">
                <h3 class="text-title">Connect it</h3>
                <p class="text-base">Copy this address, then add it to your AI app:</p>
                <div class="field flex items-center gap-2 rounded-xl py-1 pr-1 pl-3">
                  <code class="min-w-0 flex-1 text-sm break-all select-all">{{ address }}</code>
                  <Button variant="tonal" @click="copy">
                    <Check v-if="copied" /><Copy v-else />
                    <span class="grid">
                      <span :class="['col-start-1 row-start-1', copied && 'invisible']">Copy</span>
                      <span :class="['col-start-1 row-start-1', !copied && 'invisible']">Copied</span>
                    </span>
                  </Button>
                </div>
                <ul class="space-y-3 text-base">
                  <li class="flex items-start gap-3">
                    <img src="/img/assistants/claude.svg" alt="" class="mt-0.5 size-5 shrink-0" />
                    <span>
                      <strong>Claude:</strong> open
                      <a href="https://claude.ai/customize/connectors" target="_blank" rel="noopener" :class="link">Connectors</a>,
                      press Add, then Add custom connector, and paste the address.
                    </span>
                  </li>
                  <li class="flex items-start gap-3">
                    <!-- A black mark: on its own white disc, so it shows in the dark -->
                    <span class="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-white">
                      <img src="/img/assistants/chatgpt.svg" alt="" class="size-4" />
                    </span>
                    <span>
                      <strong>ChatGPT:</strong> open Plugins, press +, then Add custom MCP server, and paste the address.
                    </span>
                  </li>
                </ul>
                <p class="text-base">Then sign in with your ScotDance.app account and press Allow.</p>
              </section>

              <section id="ask" class="scroll-mt-[calc(var(--chrome-top)+1rem)] space-y-3">
                <h3 class="text-title">Things you can ask</h3>
                <ul class="rows-engraved -mx-4 [--inset:4.5rem] [--inset-end:1rem]">
                  <li v-for="idea in ideas" :key="idea.ask" class="flex items-start gap-4 px-4 py-3">
                    <span class="bg-blue-paper flex size-11 shrink-0 items-center justify-center rounded-full" aria-hidden="true">
                      <component :is="idea.icon" class="text-primary size-5" />
                    </span>
                    <span>
                      <span class="block text-base font-semibold">{{ idea.ask }}</span>
                      <span class="text-muted-foreground text-callout">{{ idea.does }}</span>
                    </span>
                  </li>
                </ul>
                <p class="text-muted-foreground text-callout">
                  Your AI reads the photo or file in the chat itself and sends ScotDance.app what it read. The file stays in
                  your chat: judges’ sheets, photos, and logos are still uploaded in the app.
                </p>
              </section>

              <section id="does" class="scroll-mt-[calc(var(--chrome-top)+1rem)] space-y-3">
                <h3 class="text-title">What it can and can’t do</h3>
                <div class="text-muted-foreground [&_:is(strong)]:text-foreground space-y-3 text-base leading-relaxed">
                  <p>
                    <strong>It sees and changes only what you can:</strong> the competitions and organisations you’re an admin
                    of. It can change details, age groups, dances, trophy events, entries, staff, platforms, the schedule, draws,
                    and results, publish a competition, add one, or start an organisation.
                  </p>
                  <p>
                    <strong>Changes are live at once.</strong> On a published competition they’re public, and results saved on
                    the day send followers a notification about a minute later.
                  </p>
                  <p>
                    <strong>It can’t</strong> invite or remove admins: who runs a competition stays your call. It can’t delete a
                    competition or an organisation, or link competitions, as those can’t be undone. And it can’t upload files,
                    as AI apps don’t pass them on.
                  </p>
                </div>
              </section>

              <section id="review" class="scroll-mt-[calc(var(--chrome-top)+1rem)] space-y-3">
                <h3 class="text-title">See what it changed</h3>
                <div class="flex items-start gap-4">
                  <span class="bg-blue-paper flex size-11 shrink-0 items-center justify-center rounded-full" aria-hidden="true">
                    <History class="text-primary size-5" />
                  </span>
                  <p class="text-muted-foreground text-base leading-relaxed">
                    Ask it, or in <RouterLink :to="{ name: 'profile' }" :class="link">Account</RouterLink>, under AI assistants,
                    tap one to see what it changed in the last 30 days, or Disconnect it. A connection ends after 60 days without
                    use.
                  </p>
                </div>
              </section>

              <section id="help" class="scroll-mt-[calc(var(--chrome-top)+1rem)] space-y-3">
                <h3 class="text-title">Help and privacy</h3>
                <p class="text-muted-foreground text-base leading-relaxed">
                  <button v-if="crisp.available" type="button" :class="link" @click="crisp.open()">Chat with support</button>
                  <template v-else>Chat from the app’s Help</template>, or email
                  <a href="mailto:admin@scotdance.app" :class="link">admin@scotdance.app</a>. The assistant receives what it reads
                  from your competitions, including dancers’ names and results:
                  <RouterLink :to="{ name: 'policies', hash: '#ai' }" :class="link">privacy</RouterLink>.
                </p>
              </section>
            </div>
          </div>
        </div>
      </section>
    </main>
  </div>
</template>
