<script setup lang="ts">
import AppBar from '@/components/nav/AppBar.vue'
import { useCrisp } from '@/composables/useCrisp'
import { whenLanded } from '@/lib/pageTransition'
import { Check, Copy } from '@lucide/vue'
import { nextTick, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

const crisp = useCrisp()
const route = useRoute()

const entryFormLine =
  'Results will be published on ScotDance.app, the free highland dancing app. See what’s shown, and why: https://scotdance.app/privacy'
const copied = ref(false)
async function copyEntryFormLine() {
  await navigator.clipboard?.writeText(entryFormLine)
  copied.value = true
  setTimeout(() => (copied.value = false), 1600)
}

// /terms and the AI help page link to a section (#terms, #ai); the router leaves hash scrolls to each page
async function toSection(hash: string) {
  if (!hash) return
  await whenLanded()
  nextTick(() => document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' }))
}
onMounted(() => toSection(route.hash))
watch(() => route.hash, toSection)
</script>

<template>
  <div class="flex flex-1 flex-col pb-[calc(var(--chrome-bottom)+1rem)]">
    <AppBar title="Privacy and terms" :fallback="{ to: { name: 'settings' }, label: 'Settings' }" />

    <main
      class="[&_:is(strong,em)]:text-foreground mx-auto w-full max-w-3xl flex-1 space-y-6 px-4 pt-[calc(var(--chrome-top)+0.25rem)] text-base leading-relaxed text-muted-foreground"
    >
      <header>
        <h1 class="text-display text-foreground">Privacy and terms</h1>
        <p class="mt-1 text-sm">Updated 21 December 2026</p>
      </header>
      <section id="privacy" class="space-y-4">
        <h2 class="text-title text-foreground">Privacy Policy</h2>

        <p>
          <em>ScotDance.app</em> is free and run by one volunteer, Murray Rowan. It follows data
          protection law, including GDPR, has no ads, and never sells your data.
        </p>

        <p><strong>What’s kept when you use the app</strong></p>
        <ul class="ml-6 list-disc space-y-1">
          <li>
            Visit stats (pages viewed, device, browser, IP address, time) are kept by Google
            Analytics and the hosting and live chat services, only to fix bugs and improve the app.
          </li>
          <li>
            If something breaks, a report of the error (the page, device and app version, and your
            account’s ID if you’re signed in) goes to Sentry so it can be fixed. It leaves out your
            name, your email, and anything you’ve typed.
          </li>
          <li>Cookies keep you signed in.</li>
          <li>
            Every service used is listed
            <a href="https://github.com/mismith/scotdance#admin" target="_blank" rel="noopener" class="hover:text-foreground underline underline-offset-4">on GitHub</a>.
          </li>
        </ul>

        <p><strong>What’s kept when you have an account</strong></p>
        <ul class="ml-6 list-disc space-y-1">
          <li>Your email, and a public display name if you set one.</li>
          <li>
            Your favourites, notifications, and dancer colours, which are private to you.
          </li>
          <li>When you last opened the demo competition, if you have. The changes you make in it stay on your device.</li>
          <li>
            All of it is kept until you delete your account, any time: on your
            <RouterLink :to="{ name: 'profile' }" class="hover:text-foreground underline underline-offset-4">account page</RouterLink>,
            tap Manage your account, then Delete account.
          </li>
        </ul>

        <p><strong>What’s shown when you’re in a competition</strong></p>
        <p>
          Published competitions show what organisers already print in the program and post
          with the results, so families and the dancing community can follow along (GDPR calls this a legitimate
          interest):
        </p>
        <ul class="ml-6 list-disc space-y-1">
          <li>
            dancers: name, competitor number, where they’re from (a town, province, state, or
            country), dance studio, age group, any duets, groups, and routines, dances, and
            placings
          </li>
          <li>judges and pipers: name, plus any photo, bio, or website the organisers add</li>
        </ul>
        <p>
          There’s nowhere to put a dancer’s birthdate, home address, or contact details. Each
          dancer’s competitions are gathered onto one profile, matched by name. Search engines
          are asked not to list dancer pages, and unpublished competitions stay private.
          Competitions stay up for as long as they’re listed.
          Anything you add to a competition is public once it’s published, so leave out
          anything sensitive.
        </p>
        <p><strong>Where it’s kept</strong></p>
        <p>
          Everything is kept on Google’s secure cloud (Firebase) in the US. Google is certified under the UK and EU agreements that approve keeping data
          there safely (<a href="https://policies.google.com/privacy/frameworks" target="_blank" rel="noopener" class="hover:text-foreground underline underline-offset-4">see Google’s certification</a>).
        </p>

        <p>
          <strong>Organisers:</strong> if your entry form needs a line about publishing results, you can use:
        </p>
        <blockquote class="flex items-start gap-3 rounded-2xl bg-muted/60 p-4">
          <p class="text-foreground min-w-0 flex-1">{{ entryFormLine }}</p>
          <button
            type="button"
            class="press bg-foreground/10 text-foreground inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold"
            @click="copyEntryFormLine"
          >
            <Check v-if="copied" class="text-done-foreground size-4" stroke-width="2.75" /><Copy v-else class="size-4" />
            <span class="grid">
              <span :class="['col-start-1 row-start-1', copied && 'invisible']">Copy</span>
              <span :class="['col-start-1 row-start-1', !copied && 'invisible']">Copied</span>
            </span>
          </button>
        </blockquote>

        <p id="ai" class="scroll-mt-[calc(var(--chrome-top)+1rem)]">
          <strong>AI assistants:</strong> organisers can connect their own AI assistant to help
          run their competitions (see <RouterLink :to="{ name: 'ai', hash: '#organisers' }" class="hover:text-foreground underline underline-offset-4">how it works</RouterLink
          >). It sees only what that organiser can, its changes can be undone for 30 days, and it
          can be disconnected any time on your
          <RouterLink :to="{ name: 'profile' }" class="hover:text-foreground underline underline-offset-4">account page</RouterLink>.
        </p>

        <p>
          <strong>To change or remove anything</strong> about you or your dancer, it’s best to ask
          the competition’s organisers, since they entered it. If that doesn’t work,
          <button v-if="crisp.available" type="button" class="hover:text-foreground underline underline-offset-4" @click="crisp.open()">get in touch by live chat</button
          ><template v-else>email <a href="mailto:admin@scotdance.app" class="hover:text-foreground underline underline-offset-4">admin@scotdance.app</a></template>
          and it’ll be sorted within a month. Data protection law gives everyone the right to see, fix, or
          remove what’s kept about them, and your local data protection office can help if you
          ever need it.
        </p>
      </section>

      <section id="terms" class="scroll-mt-[calc(var(--chrome-top)+1rem)] space-y-4">
        <h2 class="text-title text-foreground">Terms</h2>
        <p>
          <em>ScotDance.app</em> is built with care, and works hard to be reliable and accurate.
          Being free and volunteer-run, though, it can’t offer the guarantees a paid service might:
          it comes as is, and may now and then be unavailable. If results here ever differ from what
          the organisers announce, theirs are the official ones.
        </p>
        <p>
          Use it lawfully and keep your account secure. Only manage competitions and
          organisations you are responsible for, enter accurate information, and don’t misuse the
          service or try to reach anyone else’s private information. This applies equally to an
          AI assistant you connect: what it changes is changed on your behalf.
        </p>
        <p>
          Accounts that break these terms may be closed. These terms don’t limit your rights under
          applicable consumer law.
        </p>
      </section>
    </main>
  </div>
</template>
