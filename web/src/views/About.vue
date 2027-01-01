<script setup lang="ts">
import { whenLanded } from '@/lib/pageTransition'
import LogoMark from '@/components/LogoMark.vue'
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { ChevronDown, FlaskConical, Sparkles, SquarePlus, Star, Users } from '@lucide/vue'
import Medal from '@/components/Medal.vue'
import NumberCard from '@/components/NumberCard.vue'
import AppBar from '@/components/nav/AppBar.vue'
import { useCrisp } from '@/composables/useCrisp'
import { useUpdate } from '@/composables/useUpdate'
import { useWhatsNew } from '@/composables/useWhatsNew'
import { platform, STORE_URL } from '@/lib/native'
import { version } from '../../package.json'
import { smooth } from '@/lib/motion'

// About ScotDance, organised by who it's for: families, then organisers. The common questions keep
// their #faq-… links so older shared links still land on the right answer.
const crisp = useCrisp()
const whatsNew = useWhatsNew()
const footId = useId()
const isWeb = platform === 'web'
const update = useUpdate()

// The web gets the new app before the stores do. Until a store has it (/versions says), its button
// gets people the beta rather than the old app.
const storeLinks = computed(() => ({
  ios: update.inStores.ios
    ? 'https://apps.apple.com/us/app/scotdance/id1386475626'
    : 'https://testflight.apple.com/join/t4AQhrKj',
  android: update.inStores.android
    ? 'https://play.google.com/store/apps/details?id=info.mismith.scotdance'
    : 'https://play.google.com/apps/testing/info.mismith.scotdance',
}))
// In the apps, a quiet way to leave a review, never a prompt. It opens the store: its in-app rating
// pop-up has a quota, so a button for it might do nothing. Apple's link opens the review form itself.
const reviewUrl = platform === 'ios' ? `${STORE_URL.ios}?action=write-review` : STORE_URL[platform]
const year = new Date().getFullYear()

// What families get, each beside the real thing they'll see in the app.
const forFamilies = [
  { piece: 'favourite', title: 'Favourite your dancers', body: 'Your own, or your whole studio, at a glance on Home.' },
  { piece: 'number', title: 'Know when they’re on', body: 'Their platform, dancing order, and session, straight from the organisers’ schedule.' },
  { piece: 'ribbon', title: 'Results as they happen', body: 'Placings show up as soon as they’re entered, even when you can’t be there.' },
  { piece: 'record', title: 'Every result, on record', body: 'All their placings, season after season.' },
] as const

// Answers are HTML, a <p> per paragraph.
const faqs: { id: string; q: string; a?: string }[] = [
  {
    id: 'free',
    q: 'Does it cost anything?',
    a: '<p>No! It’s free for families and organisers alike, anywhere in the world, and there’s no plan for that to ever change.</p><p>There are no ads, no subscriptions, and no paid extras. Everyone gets everything, whether you’re following one dancer or running a whole competition. It’s a not-for-profit, volunteer-run project, and its code is open for anyone to read on <a href="https://github.com/mismith/scotdance" target="_blank" rel="noopener" class="text-primary underline">GitHub</a>.</p>',
  },
  {
    id: 'worldwide',
    q: 'Can I use it in any country?',
  },
  {
    id: 'download',
    q: 'Do I need to download anything?',
    a: '<p>No. Everything works in any web browser at <a href="https://scotdance.app" class="text-primary underline">scotdance.app</a>, on a phone, tablet, or computer, with nothing to install.</p><p>The App Store and Google Play apps are optional, but handy: ScotDance.app sits on your home screen, opens straight to your dancers, and can send a notification the moment they place, even when it’s closed. A browser can only show new placings while the page is open.</p><p>Sign in with the same account on each device and your favourites come with you.</p>',
  },
  {
    id: 'alerts',
    q: 'Can I get a notification when my dancer places?',
    a: '<p>Yes. Sign in, find your dancer, and tap Favourite. Every dancer you favourite gets notifications, and the bell beside Favourite turns them off (or back on) for just that dancer.</p><p>In the App Store and Google Play apps, turn on Push notifications in Settings, then choose which ones you want: <strong>Results</strong>, the moment your dancers’ placings are posted; <strong>Morning of</strong>, who’s dancing today, first thing on competition day; and <strong>Dancer list is up</strong>, when a competition you get notifications for posts its dancers and schedule.</p><p>In a web browser, a banner pops up when one of your dancers places, as long as ScotDance.app is open.</p>',
  },
  {
    id: 'results',
    q: 'Where do the schedules and results come from?',
    a: '<p>From each competition’s own organisers. They add the competition, import their entry list, build the schedule, and enter the results on the day, so what you see matches the program and what’s announced.</p><p>Results show up as soon as they’re entered. At most competitions that’s soon after they’re read out, but it’s up to the organisers: some enter them as the day goes, others afterwards. Some don’t add a schedule, and a few choose not to share results here at all.</p><p>If a name, number, or placing looks wrong, the competition’s organisers can fix it. Let them know, and once it’s fixed it changes for everyone.</p>',
  },
  {
    id: 'add',
    q: 'My competition isn’t here. Can it be added?',
    a: '<p>Yes, for free. Its organisers, or someone helping them, can add it from <a href="/competitions/add" class="text-primary underline">Add a competition</a>: a few questions about when and where it is, and who runs it. Many go live straight away; others just need a quick look first, and you’ll hear by email once it’s live.</p><p>From there it’s theirs to run. They can invite other admins, import the entry list from a spreadsheet (which sets up the categories and age groups too), build the schedule platform by platform, and post results on the day. It can stay private until it’s ready.</p><p>To see how it works first, <a href="/demo" class="text-primary underline">try the demo</a>: a made-up competition you can change however you like. Only you can see it. You’ll need to sign in first.</p><p>If you’re a parent, dancer, or teacher, pass the link along to your organisers.</p>',
  },
  {
    id: 'old-app',
    q: 'Can I still use the old app?',
    a: '<p>On your phone, yes, until it updates to the new one. The two share everything, so a schedule or result entered in either one shows up in both. A few newer things, like trophy events and judges’ sheets, only show in the new one.</p><p>If you run a competition and need the old site for something, it’s still at <a href="https://classic.scotdance.app" class="text-primary underline">classic.scotdance.app</a> for now.</p>',
  },
  {
    id: 'moving',
    q: 'I used the old app. Do I need to set anything up again?',
    a: '<p>No. Sign in with the same email address and password, and your favourites are already there. So are any competitions you run, with everything you’ve entered.</p><p>Your favourite dancers now carry over from one competition to the next. They’re matched by name, so if one is missing, find them and tap Favourite again.</p>',
  },
  {
    id: 'organisers-moved',
    q: 'I run competitions. Where did everything go?',
    a: '<p>The pencil at the top of your competition still opens its admin side, now called Manage. There’s also a list of everything you run under <a href="/manage" class="text-primary underline">Manage</a>, in the More menu. Most things kept their name; these ones moved:</p><ul class="ml-6 list-disc space-y-1"><li><strong>Info</strong> is now Details.</li><li><strong>Permissions</strong> is now Admins, where you invite people to help.</li><li><strong>Attribution</strong> is now Staff: judges, pipers, helpers, and sponsors.</li><li><strong>Dance Groups</strong> is now part of Age groups: tap one to choose its dances and set its draws.</li><li><strong>Import</strong> is in Dancers.</li><li><strong>Export</strong> is in Results, as Download all results.</li><li>The <strong>Championship</strong> switch for placings is now Lowest place first.</li></ul><p>To look around without touching your own competition, <a href="/demo" class="text-primary underline">try the demo</a>.</p><p>Everything still saves as you go. If something isn’t where you’d expect, use Help &amp; feedback in the More menu and you’ll get a real person.</p>',
  },
  {
    id: 'independence',
    q: 'Is ScotDance.app affiliated with any association, governing body, or competition?',
    a: '<p>No, it’s completely independent: a not-for-profit, volunteer-run endeavour, built by a Highland dance family. No association, governing body, or competition runs it, pays for it, or decides what goes in it.</p><p>Each competition’s details and results come from its own organisers, who choose to add it here.</p>',
  },
  {
    id: 'ai',
    q: 'Does ScotDance.app use AI?',
    a: '<p>Only as a tool to help build it. There’s no AI in the app itself, and it’s not there to replace anyone: a person decides what gets built, and a real person answers when you ask for help.</p><p>Organisers who already use an AI assistant can choose to connect it to the competitions they run. There’s more on <a href="/ai" class="text-primary underline">how ScotDance.app uses AI</a>.</p>',
  },
  {
    id: 'favourites',
    q: 'Can anyone see which dancers I’ve favourited?',
    a: '<p>No. Your favourites, and the colours or tartans you choose for them, are private to your account. Nobody else can see who you follow, not the dancers, their teachers, or the organisers.</p><p>They’re saved with your account, so they’re the same on every device you sign in on.</p>',
  },
  {
    id: 'privacy',
    q: 'Is it safe to use? What about privacy?',
    a: '<p>Yes, it’s completely legitimate. ScotDance.app isn’t a business and never will be. It’s free, it has no ads and nothing to upsell, and nobody’s information is ever sold, shared, or used to make money. It was built by a Highland dance family, and it’s kept running for the community, not for profit.</p><p>It checks all the security boxes you’d expect: every connection is encrypted, and your email address and favourites can only be read by you.</p><p>Organisers enter the same details that are already in the program and the results they post afterwards: names, competitor numbers, towns, studios, routines, age groups, and placings. The difference is it’s all in one place, so each dancer’s results gather onto one profile, season after season. It never asks for a birthdate, home address, or contact details, and search engines are asked not to list dancer pages.</p><p>Your own account is just an email address and a password, plus a display name if you want one. You can delete it, and everything that goes with it, any time: on your Account page, tap Manage your account, then Delete account. There’s more on the <a href="/policies" class="text-primary underline">privacy and terms</a> page.</p>',
  },
]

const route = useRoute()
const open = ref(new Set<string>())
const toggle = (id: string) => {
  const next = new Set(open.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  open.value = next
}
async function applyHash(hash: string) {
  await whenLanded()
  if (hash === '#faqs') {
    nextTick(() => document.getElementById('faqs')?.scrollIntoView({ block: 'start' }))
    return
  }
  const id = hash.match(/^#faq-(.+)$/)?.[1]
  if (!id || !faqs.some((f) => f.id === id)) return
  if (!open.value.has(id)) toggle(id)
  nextTick(() => document.getElementById(`faq-${id}`)?.scrollIntoView({ behavior: smooth(), block: 'start' }))
}
onMounted(() => applyHash(route.hash))
watch(() => route.hash, applyHash)
</script>

<template>
  <div class="flex flex-1 flex-col pb-[calc(var(--chrome-bottom)+1.5rem)]">
    <AppBar title="About ScotDance.app" :fallback="{ to: { name: 'home' }, label: 'Home' }" />

    <main class="mx-auto w-full max-w-3xl space-y-8 px-4 pt-[calc(var(--chrome-top)+0.5rem)]">
      <header class="brand-panel rounded-3xl p-5">
        <LogoMark class="size-16" />
        <h1 class="text-display mt-3 text-[1.5625rem] text-balance">From the <span class="whitespace-nowrap">warm-up</span> to the awards.</h1>
        <p class="mt-2 text-base font-medium">
          Browse competitions, favourite your dancers, and see results as they happen. Free, anywhere in the world.
        </p>
        <div class="mt-4 flex flex-wrap gap-2">
          <RouterLink
            :to="{ name: 'home' }"
            class="bg-primary-foreground text-primary-fill press inline-flex h-12 items-center gap-2 rounded-full px-5 text-base font-semibold"
          >
            <Users class="size-5" /> Go to your dancers
          </RouterLink>
          <button
            type="button"
            class="press inline-flex h-12 items-center gap-2 rounded-full bg-white/15 px-5 text-base font-semibold"
            @click="whatsNew.show()"
          >
            <Sparkles class="size-5" /> What’s new
          </button>
        </div>
      </header>

      <section class="space-y-3">
        <h2 class="text-section">For families</h2>
        <ul class="rows-engraved -mx-4 [--inset:5.75rem] [--inset-end:1rem]">
          <li v-for="f in forFamilies" :key="f.title" class="flex items-center gap-4 px-4 py-3">
            <span class="flex w-15 shrink-0 justify-center" aria-hidden="true">
              <Medal v-if="f.piece === 'ribbon'" :place="1" />
              <NumberCard v-else-if="f.piece === 'number'" number="107" color="var(--dancer-1)" size="sm" />
              <span v-else-if="f.piece === 'favourite'" class="bg-blue-paper flex size-11 items-center justify-center rounded-full">
                <Star class="fill-secondary text-secondary size-6" />
              </span>
              <span v-else class="flex -space-x-2.5">
                <Medal :place="2" size="sm" />
                <Medal :place="1" size="sm" />
              </span>
            </span>
            <span>
              <span class="block text-base font-semibold">{{ f.title }}</span>
              <span class="text-muted-foreground text-callout">{{ f.body }}</span>
            </span>
          </li>
        </ul>
      </section>

      <section class="space-y-3">
        <h2 class="text-section">For organisers</h2>
        <div class="space-y-3">
          <p class="text-base">
            <span class="font-semibold">Run the day without the paper.</span>
            Build the schedule, import your dancers, and post results as they’re announced. It keeps every result on record for later. Free, for any competition.
          </p>
          <div class="flex flex-wrap gap-2">
            <RouterLink
              :to="{ name: 'competitions.add' }"
              class="bg-blue-paper text-primary press inline-flex h-11 items-center gap-2 rounded-full px-4 text-base font-semibold"
            >
              <SquarePlus class="size-5" /> Add a competition
            </RouterLink>
            <RouterLink to="/demo" class="bg-blue-paper text-primary press inline-flex h-11 items-center gap-2 rounded-full px-4 text-base font-semibold">
              <FlaskConical class="size-5" /> Try the demo
            </RouterLink>
          </div>
        </div>
      </section>

      <section v-if="isWeb" class="space-y-3">
        <h2 class="text-section">Get the app</h2>
        <p class="text-muted-foreground text-callout">
          {{ !update.inStores.ios || !update.inStores.android ? 'Get the new app early on your phone' : 'Install it on your phone' }}, or just bookmark it in any browser.
        </p>
        <div class="flex flex-wrap gap-3">
          <a :href="storeLinks.ios" target="_blank" rel="noopener" aria-label="Download on the App Store" class="press rounded-lg">
            <img src="/img/app-store.svg" alt="Download on the App Store" class="h-12" />
          </a>
          <a :href="storeLinks.android" target="_blank" rel="noopener" aria-label="Get it on Google Play" class="press rounded-lg">
            <img src="/img/play-store.svg" alt="Get it on Google Play" class="h-12" />
          </a>
        </div>
      </section>

      <section id="faqs" class="scroll-mt-(--chrome-top) space-y-3">
        <h2 class="text-section">Questions and answers</h2>
        <ul class="rows-engraved -mx-4 [--inset:1rem] [--inset-end:1rem]">
          <li v-for="f in faqs" :id="`faq-${f.id}`" :key="f.id" class="scroll-mt-[calc(var(--chrome-top)+0.5rem)]">
            <button
              type="button"
              class="press-row focus-inset flex min-h-14 w-full items-center gap-3 py-3 pr-3 pl-4 text-left"
              :aria-expanded="open.has(f.id)"
              :aria-controls="`faq-panel-${f.id}`"
              @click="toggle(f.id)"
            >
              <span class="flex-1 text-base font-medium">{{ f.q }}</span>
              <ChevronDown
                :class="[
                  'text-muted-foreground size-5 shrink-0 transition-transform duration-(--dur-slow) ease-snappy motion-reduce:transition-none',
                  open.has(f.id) && 'rotate-180',
                ]"
              />
            </button>
            <!-- The answer grows open, rather than snapping the page down. -->
            <div
              :id="`faq-panel-${f.id}`"
              :inert="!open.has(f.id)"
              :class="[
                'grid transition-[grid-template-rows,opacity] duration-(--dur-slow) ease-snappy motion-reduce:transition-none',
                open.has(f.id) ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0',
              ]"
            >
              <div class="text-muted-foreground overflow-hidden px-4 text-base leading-relaxed">
                <div v-if="f.id === 'worldwide'" class="space-y-3 pb-4">
                  <p>Yes, anywhere in the world. Any competition, in any country, can be added for free, and families anywhere can follow along.</p>
                  <p>
                    If you’d like to bring it to your country, city, or town, please
                    <button v-if="crisp.available" type="button" class="text-primary font-semibold underline" @click="crisp.open()">get in touch</button><template v-else>get in touch</template>
                    for a hand getting your first competition set up.
                  </p>
                </div>
                <div v-else class="space-y-3 pb-4" v-html="f.a" />
              </div>
            </div>
          </li>
        </ul>
      </section>

      <footer class="text-muted-foreground border-foreground/12 border-t pt-6 pb-2 text-sm">
        <div class="md:flex md:gap-14">
          <div class="mb-6 md:w-80">
            <div class="flex items-center gap-2.5">
              <LogoMark class="text-primary size-9" />
              <span class="text-foreground text-[1.0625rem] font-bold">ScotDance.app</span>
            </div>
            <!-- Wraps at the comma, not mid-phrase -->
            <p class="mt-2.5"><span class="inline-block">Built by a Highland dance family,</span> <span class="inline-block">for Highland dance families.</span></p>
            <div v-if="isWeb" class="mt-4 flex flex-wrap gap-2.5">
              <a :href="storeLinks.ios" target="_blank" rel="noopener" aria-label="Download on the App Store" class="press rounded-lg">
                <img src="/img/app-store.svg" alt="Download on the App Store" class="h-10" />
              </a>
              <a :href="storeLinks.android" target="_blank" rel="noopener" aria-label="Get it on Google Play" class="press rounded-lg">
                <img src="/img/play-store.svg" alt="Get it on Google Play" class="h-10" />
              </a>
            </div>
          </div>
          <div class="grid grid-cols-2 gap-4 md:ml-auto md:grid-cols-[10.5rem_10.5rem]">
            <nav :aria-labelledby="`${footId}-all`">
              <h2 :id="`${footId}-all`" class="text-foreground mb-1 font-semibold">For everyone</h2>
              <ul class="text-foreground">
                <li><button type="button" class="py-1.5 hover:underline" @click="whatsNew.show()">What’s new</button></li>
                <li v-if="crisp.available"><button type="button" class="py-1.5 hover:underline" @click="crisp.open()">Help &amp; feedback</button></li>
                <li v-if="reviewUrl"><a :href="reviewUrl" target="_blank" rel="noopener" class="inline-block py-1.5 hover:underline">Write a review</a></li>
                <li><RouterLink :to="{ name: 'policies' }" class="inline-block py-1.5 hover:underline">Privacy &amp; terms</RouterLink></li>
              </ul>
            </nav>
            <nav :aria-labelledby="`${footId}-org`">
              <h2 :id="`${footId}-org`" class="text-foreground mb-1 font-semibold">For organisers</h2>
              <ul class="text-foreground">
                <li><RouterLink to="/demo" class="inline-block py-1.5 hover:underline">Demo competition</RouterLink></li>
                <li><a href="https://toolkit.scotdance.app" target="_blank" rel="noopener" class="inline-block py-1.5 hover:underline">Toolkit</a></li>
                <li><RouterLink :to="{ name: 'ai' }" class="inline-block py-1.5 hover:underline">AI assistants</RouterLink></li>
              </ul>
            </nav>
          </div>
        </div>
        <div class="border-foreground/12 mt-6 flex items-center justify-between gap-3 border-t pt-2">
          <p>2017–{{ year }} · <a href="https://mur.bot" target="_blank" rel="noopener" class="hover:underline">Murray Rowan</a> · v{{ version }}</p>
          <div class="text-primary -mr-2 flex">
            <a href="https://www.instagram.com/scotdance.app" target="_blank" rel="noopener" aria-label="Instagram" class="press grid size-10 place-items-center rounded-full">
              <svg viewBox="0 0 24 24" class="size-[1.375rem]" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="20" x="2" y="2" rx="5" ry="5" /><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" /><line x1="17.5" x2="17.51" y1="6.5" y2="6.5" /></svg>
            </a>
            <a href="https://www.facebook.com/profile.php?id=61597953332523" target="_blank" rel="noopener" aria-label="Facebook" class="press grid size-10 place-items-center rounded-full">
              <svg viewBox="0 0 24 24" class="size-[1.375rem]" fill="currentColor" aria-hidden="true"><path d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z" /></svg>
            </a>
            <a href="https://github.com/mismith/scotdance" target="_blank" rel="noopener" aria-label="Source code on GitHub" class="press grid size-10 place-items-center rounded-full">
              <svg viewBox="0 0 24 24" class="size-[1.375rem]" fill="currentColor" aria-hidden="true"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" /></svg>
            </a>
          </div>
        </div>
      </footer>
    </main>
  </div>
</template>
