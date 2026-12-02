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
          <em>ScotDance.app</em> uses enterprise-grade services and industry-standard
          security practices for storing and communicating all data.
          <em>ScotDance.app</em> does not share, sell, or advertise with user data in any
          capacity.
        </p>

        <p>
          <strong>
            Any potentially user-identifying data gathered is used exclusively for the
            purpose of improving the app, fixing bugs in the code, providing support, etc.
          </strong>
        </p>

        <p>
          <strong>If you navigate/use the site/app</strong>, common web traffic stats are
          collected:
        </p>
        <ul class="ml-6 list-disc space-y-1">
          <li>
            basic visit information, like: pages viewed, IP addresses, dates and times
            (kept by Google Analytics and the hosting and live chat services; there are
            no ads)
          </li>
          <li>
            device-type information, e.g.: operating system, web browser name and version
          </li>
          <li>
            information required by third-party services in order to function; for
            instance: cookies for determining login state
          </li>
        </ul>

        <p>
          <strong>If you sign up for an account</strong>, the following user data is
          stored:
        </p>
        <ul class="ml-6 list-disc space-y-1">
          <li>your email address</li>
          <li>
            your (public) display name, should you choose to set one in your profile
          </li>
          <li>
            your favourites, the competitions you get alerts for, and the colours you pick
            for your dancers (these are private to you)
          </li>
        </ul>

        <p>
          <strong>If you submit a competition and/or edit competition data</strong>, it is
          assumed that:
        </p>
        <ul class="ml-6 list-disc space-y-1">
          <li>
            this information is publicly shareable, given that you are explicitly entering
            into the system
          </li>
          <li>
            any potentially sensitive information input is done so at your own discretion
          </li>
        </ul>

        <p>
          <strong>If you, or your dancer, are in a published competition</strong>, the
          details organisers print in the program and post with the results are public:
        </p>
        <ul class="ml-6 list-disc space-y-1">
          <li>
            for dancers: name, competitor number, where they’re from (a town, province,
            state or country), dance studio, age group, any duets, groups and routines, dances
            and placings
          </li>
          <li>
            for judges and pipers: name, plus any photo, bio or website the organisers add
          </li>
        </ul>
        <p>
          Organisers enter these from their own entries. <em>ScotDance.app</em> doesn’t
          take entries itself, and has nowhere to put a dancer’s birthdate, home address
          or contact details. Each person’s competitions are gathered onto one profile,
          matched by name, so families can keep up with a dancer from one competition to
          the next and keep a record of their results. Search engines like Google are asked
          not to list dancer pages, and competitions that aren’t published stay private.
        </p>
        <p>
          Results are shown for the same reason organisers print them: so families and the
          dancing community can follow along.
        </p>
        <p>
          To see, correct or remove anything about you or your dancer, ask the competition’s
          organisers, email
          <a
            href="mailto:admin@scotdance.app"
            class="hover:text-foreground underline underline-offset-4"
            >admin@scotdance.app</a
          >, or
          <button
            v-if="crisp.available"
            type="button"
            class="hover:text-foreground underline underline-offset-4"
            @click="crisp.open()"
          >
            chat</button
          ><template v-else>chat</template>. Every request gets a reply within a month.
          <em>ScotDance.app</em> is run, and its data looked after, by one volunteer, Murray
          Rowan. In the UK or EU, you can also complain to your data protection regulator
          (the ICO in the UK).
        </p>
        <p>
          <strong>Where it’s kept:</strong> with Google (Firebase) in the United States, under
          the UK and EU agreements for sending data there. Competitions stay as long as they’re
          listed. Account data stays until you delete your account.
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

        <hr class="border-border/60 my-6" />

        <p>
          If desired, you can
          <strong>permanently delete your <em>ScotDance.app</em> account</strong>
          and all associated data. To do so:
        </p>
        <ol class="ml-6 list-decimal space-y-1">
          <li>log into your account,</li>
          <li>
            visit the
            <RouterLink
              :to="{ name: 'profile' }"
              class="hover:text-foreground underline underline-offset-4"
            >
              Account
            </RouterLink>
            page,
          </li>
          <li>select &ldquo;Delete account&rdquo;,</li>
          <li>confirm, entering your password if your account has one.</li>
        </ol>

        <hr class="border-border/60 my-6" />

        <p>
          Additionally, a complete list of third-party products/services used to
          administer <em>ScotDance.app</em> is available
          <a
            href="https://github.com/mismith/scotdance#admin"
            target="_blank"
            rel="noopener"
            class="hover:text-foreground underline underline-offset-4"
          >
            on GitHub</a
          >.
        </p>
      </section>

      <section id="terms" class="scroll-mt-[calc(var(--chrome-top)+1rem)] space-y-4">
        <h2 class="text-title text-foreground">Terms</h2>
        <p>
          <em>ScotDance.app</em> is free, run by one volunteer, and comes as is, with no
          guarantees, and may be unavailable at times. Results shown here are for convenience:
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
