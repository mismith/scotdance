<script setup lang="ts">
import AppBar from '@/components/nav/AppBar.vue'
import { useCrisp } from '@/composables/useCrisp'
import { whenLanded } from '@/lib/pageTransition'
import { nextTick, onMounted, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

const crisp = useCrisp()
const route = useRoute()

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
      <h1 class="text-display text-foreground">Privacy and terms</h1>
      <section id="privacy" class="space-y-4">
        <h2 class="text-title text-foreground">Privacy Policy</h2>

        <p>
          <em>ScotDance.app</em> is free and run by one volunteer, Murray Rowan. It has no ads,
          and never sells or shares your data.
        </p>

        <p><strong>Using the app</strong></p>
        <ul class="ml-6 list-disc space-y-1">
          <li>
            Visit stats (pages viewed, device, browser, IP address, time) are kept by Google
            Analytics and the hosting and chat services, only to fix bugs and improve the app.
          </li>
          <li>Cookies keep you signed in.</li>
          <li>
            Every service used is listed
            <a href="https://github.com/mismith/scotdance#admin" target="_blank" rel="noopener" class="hover:text-foreground underline underline-offset-4">on GitHub</a>.
          </li>
        </ul>

        <p><strong>Your account</strong></p>
        <ul class="ml-6 list-disc space-y-1">
          <li>Your email, and a public display name if you set one.</li>
          <li>
            Your favourites, alerts and dancer colours, which are private to you.
          </li>
          <li>
            Delete it all any time in
            <RouterLink :to="{ name: 'profile' }" class="hover:text-foreground underline underline-offset-4">Account</RouterLink>
            › Delete account.
          </li>
        </ul>

        <p><strong>Competitions</strong></p>
        <p>
          Published competitions show what organisers already print in the program and post
          with the results, so families and the dancing community can follow along:
        </p>
        <ul class="ml-6 list-disc space-y-1">
          <li>
            dancers: name, competitor number, where they’re from (a town, province, state or
            country), dance studio, age group, any duets, groups and routines, dances and
            placings
          </li>
          <li>judges and pipers: name, plus any photo, bio or website the organisers add</li>
        </ul>
        <p>
          There’s nowhere to put a dancer’s birthdate, home address or contact details. Each
          dancer’s competitions are gathered onto one profile, matched by name. Search engines
          are asked not to list dancer pages, and unpublished competitions stay private.
          Anything you add to a competition is public once it’s published, so leave out
          anything sensitive.
        </p>

        <p>
          <strong>To change or remove anything</strong> about you or your dancer, ask the
          organisers, email
          <a href="mailto:admin@scotdance.app" class="hover:text-foreground underline underline-offset-4">admin@scotdance.app</a>, or
          <button v-if="crisp.available" type="button" class="hover:text-foreground underline underline-offset-4" @click="crisp.open()">chat</button
          ><template v-else>chat</template>, and it’ll be sorted within a month. These are your rights
          under UK and EU data law, which also looks after any concerns through your local data
          protection office.
        </p>

        <p>
          <strong>Where it’s kept:</strong> on Google’s secure cloud (Firebase) in the US,
          which UK and EU data rules approve for keeping data safely. Competitions stay while they’re listed, and
          your account until you delete it.
        </p>

        <h3 id="ai" class="text-heading text-foreground scroll-mt-[calc(var(--chrome-top)+1rem)] pt-2">Connected AI assistants</h3>
        <p>
          Organisers can connect their own AI assistant, such as Claude or ChatGPT, to manage their
          competitions and organisations (<RouterLink
            :to="{ name: 'ai' }"
            class="hover:text-foreground underline underline-offset-4"
            >how it works</RouterLink
          >). The assistant receives what it reads from the competitions and organisations that
          organiser is an admin of, including dancers’ names, entries and results, and nothing
          from anyone else’s account. <em>ScotDance.app</em> keeps the assistant’s name, when it
          was connected and last used, access codes stored only in a form that cannot be read
          back, and each change it made, which is kept for 30 days so it can be undone. Access
          ends after an hour unless renewed, after 60 days without use, or at once with
          Disconnect in Account. What the assistant does with what it reads is governed by that
          assistant’s own privacy policy.
        </p>
      </section>

      <section id="terms" class="scroll-mt-[calc(var(--chrome-top)+1rem)] space-y-4">
        <h2 class="text-title text-foreground">Terms</h2>
        <p>
          <em>ScotDance.app</em> comes as is, with no guarantees, and may be unavailable at
          times. Results shown here are for convenience:
          if they differ, the official results are the ones the organisers announce.
        </p>
        <p>
          Use it lawfully and keep your account secure. Only manage competitions and
          organisations you are responsible for, enter accurate information, and don’t misuse the
          service or try to reach anyone else’s private information. This applies equally to an
          AI assistant you connect: what it changes is changed on your behalf.
        </p>
        <p>
          <strong>For organisers:</strong> the entries you add are used only to show your
          competition and each dancer’s profile, kept secure, and corrected or removed when you
          ask. If your entry form needs a line about this, you can use: “Names, competitor
          numbers, where dancers are from, studio, age groups and results will be published on
          ScotDance.app (next.scotdance.app/privacy), which is hosted outside the UK.”
        </p>
        <p>
          Accounts that break these terms may be closed. These terms don’t limit your rights under
          applicable consumer law.
        </p>
      </section>
    </main>
  </div>
</template>
