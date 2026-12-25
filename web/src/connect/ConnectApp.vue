<script setup lang="ts">
import AsyncButton from '@/components/AsyncButton.vue'
import MeAvatar from '@/components/MeAvatar.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { get } from 'firebase/database'
import { verifyEmailForOwner } from './verifyEmail'
import { httpsCallable } from 'firebase/functions'
import { Check, ChevronRight, LoaderCircle } from '@lucide/vue'
import { dataRef, functions } from '@/firebase'
import { useAuthStore } from '@/stores/auth'
import { useMeStore } from '@/stores/me'
import { sendToInbox } from '@/lib/admin/inbox'
import { gridFromText, parseGrid } from '@/lib/admin/importDancers'
import { isSameDay, parseDate } from '@/lib/format'
import Dialog from '@/components/Dialog.vue'
import DateTile from '@/components/DateTile.vue'
import EmptyState from '@/components/EmptyState.vue'
import LogoMark from '@/components/LogoMark.vue'
import LoginForm, { type LoginStep } from '@/components/LoginForm.vue'
import Button from '@/components/ui/Button.vue'
import { CHANNEL, TOOLS, audienceFor, isAllowedOrigin, isFromTool, readItem, toolOf, type PassAudience, type ToTool, type ToolItem } from './protocol'

// Two jobs, one sheet over the tool, the app's own: the tool draws none of it
// (protocol.ts, ADR 0015).
// - send: sign in (if this browser isn't already), tap the competition, and
//   the list is in its Import dancers, open in a new tab.
// - signIn: "Sign in with ScotDance.app" for a tool on another project
//   (Challenge): sign in, or continue as whoever is, and the tool gets a
//   short-lived pass saying who you are (functions/src/toolPass.ts).

const auth = useAuthStore()
const me = useMeStore()

const embedded = window.parent !== window
const dev = import.meta.env.DEV || import.meta.env.MODE === 'emulator'
const localTools = {
  entries: import.meta.env.VITE_LOCAL_ENTRIES_ORIGIN,
  connect: import.meta.env.VITE_LOCAL_CONNECT_ORIGIN,
  binder: import.meta.env.VITE_LOCAL_BINDER_ORIGIN,
  challenge: import.meta.env.VITE_LOCAL_CHALLENGE_ORIGIN,
}

// The tool that opened us, once it has handed over its list.
const toolOrigin = ref<string | null>(null)
const item = ref<ToolItem | null>(null)
const mode = ref<'send' | 'signIn' | null>(null)
const audience = ref<PassAudience | null>(null)
const toolName = computed(() => (audience.value ? TOOLS[toolOf(audience.value)].name : null))
// The sheet says everything the pass carries: a name and email for every tool, and more for a tool that gets more
const toolGets = computed(() => {
  const tool = audience.value ? TOOLS[toolOf(audience.value)] : null
  return tool && 'alsoGets' in tool ? `your name, email address, and ${tool.alsoGets}` : 'your name and email address'
})
const unreadable = ref(false)
const open = ref(false)
const passError = ref<string | null>(null)

function tell(message: ToTool) {
  if (toolOrigin.value) window.parent.postMessage({ channel: CHANNEL, ...message }, toolOrigin.value)
}

function onMessage(e: MessageEvent) {
  // Only the window that framed us, from one of ScotDance.app's own sites, once.
  if (e.source !== window.parent || toolOrigin.value || !isAllowedOrigin(e.origin, { dev, localTools })) return
  if (!isFromTool(e.data)) return
  toolOrigin.value = e.origin
  if (e.data.type === 'verifyEmail') {
    const target = audienceFor(e.data.audience, e.origin, { dev, localTools })
    const uid = e.data.uid
    if (!target || typeof uid !== 'string' || !uid || uid.length > 128) {
      tell({ type: 'verificationResult', error: 'Open verification from your signed-in account.' })
      return
    }
    verificationUid.value = uid
    return
  }
  mode.value = e.data.type
  if (e.data.type === 'signIn') {
    audience.value = audienceFor(e.data.audience, e.origin, { dev, localTools })
    unreadable.value = !audience.value
    // Asked for from a tool's "Create one": the new-account form first (signed in already, they just continue)
    if (e.data.register === true) loginStep.value = 'register'
  } else {
    item.value = readItem(e.data.item)
    unreadable.value = !item.value
  }
  open.value = true
}

// Email stays within the identity origin. Tools receive only success/failure.
const verificationUid = ref<string>()
let verifying = false
watch([verificationUid, () => auth.authReady], async ([uid, ready]) => {
  if (!uid || !ready || verifying) return
  verifying = true
  try {
    await verifyEmailForOwner(() => auth.user, uid)
    tell({ type: 'verificationResult' })
  } catch (error) {
    const code = (error as { code?: string }).code
    tell({ type: 'verificationResult', error: code === 'auth/too-many-requests' ? 'Too many requests. Please wait before trying again.' : error instanceof Error && !code ? error.message : 'Could not send the verification email. Please try again.' })
  }
})

onMounted(() => {
  if (!embedded) return
  window.addEventListener('message', onMessage)
  // Who framed us isn't known yet, and this says nothing: ask for the list.
  window.parent.postMessage({ channel: CHANNEL, type: 'hello' }, '*')
})
onBeforeUnmount(() => window.removeEventListener('message', onMessage))

// Showing: the tool matches the iframe's colour scheme (or the browser paints
// it opaque), shows it, and fades its own placeholder out.
// Connect restores a session silently; reveal the sheet only when interaction is needed.
watch(
  () => open.value && (audience.value !== 'connect' ||
    (auth.authReady && (!auth.user || !!passError.value))),
  async (show) => {
    if (!show) return
    await nextTick()
    tell({ type: 'ready', scheme: document.documentElement.classList.contains('dark') ? 'dark' : 'light' })
  },
)


// What's being sent, in a line: "57 dancers in 9 age groups, from Splits".
const summary = computed(() => {
  if (!item.value) return null
  const dancers = parseGrid(gridFromText(item.value.text))?.dancers ?? []
  const groups = new Set(dancers.map((d) => `${d.category}|${d.group}`)).size
  const from = `from ${item.value.source}`
  if (!dancers.length) return `${item.value.name}, ${from}`
  const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`
  return groups > 1
    ? `${n(dancers.length, 'dancer')} in ${n(groups, 'age group')}, ${from}`
    : `${n(dancers.length, 'dancer')}, ${from}`
})

// Signing in: the app's own form, titled by its step.
const loginStep = ref<LoginStep>('signin')

// The competitions you organise (not every one a system admin could),
// coming up first (soonest at the top), then earlier ones (latest first).
interface Option {
  id: string
  name: string
  date?: number | string
  location?: string
}
const competitions = ref<Option[] | null>(null)
watch(
  () => (me.permissionsLoaded ? me.managedCompetitionIds.join(',') : null),
  async (ids) => {
    competitions.value = null
    if (ids === null) return
    const list = await Promise.all(
      (ids ? ids.split(',') : []).map(async (id) => {
        const snap = await get(dataRef(`competitions/${id}`)).catch(() => null)
        const c = snap?.val() as Omit<Option, 'id'> | null
        return c ? { ...c, id, name: c.name || 'Untitled competition' } : null
      }),
    )
    competitions.value = list.filter((c): c is Option => !!c)
  },
  { immediate: true },
)
const startOfToday = () => new Date().setHours(0, 0, 0, 0)
const at = (c: Option) => (c.date ? parseDate(c.date).getTime() : NaN)
const upcoming = computed(() =>
  (competitions.value ?? [])
    .filter((c) => !(at(c) < startOfToday()))
    .sort((a, b) => (at(a) || Infinity) - (at(b) || Infinity)),
)
const earlier = computed(() =>
  (competitions.value ?? []).filter((c) => at(c) < startOfToday()).sort((a, b) => at(b) - at(a)),
)
const lists = computed(() =>
  [
    { label: 'Coming up', rows: upcoming.value },
    { label: 'Earlier', rows: earlier.value },
  ].filter((l) => l.rows.length),
)
const destination = computed(() => item.value?.competitionId
  ? competitions.value?.find((c) => c.id === item.value?.competitionId) ?? null
  : null)

type Step = 'loading' | 'signin' | 'continue' | 'pick' | 'destination' | 'unavailable' | 'none' | 'sent' | 'unreadable'
const sent = ref<{ name: string; url: string; tabOpened: boolean } | null>(null)
const step = computed<Step>(() => {
  if (unreadable.value) return 'unreadable'
  if (sent.value) return 'sent'
  if (!auth.authReady) return 'loading'
  // Silent session handoffs must not mount a hidden password form.
  if (handingOff.value && audience.value === 'connect') return 'loading'
  if (!auth.isSignedIn || handingOff.value) return 'signin'
  if (audience.value) return 'continue'
  if (!competitions.value) return 'loading'
  if (item.value?.competitionId) return destination.value ? 'destination' : 'unavailable'
  return competitions.value.length ? 'pick' : 'none'
})

const title = computed(() => {
  switch (step.value) {
    case 'signin':
      if (loginStep.value === 'register') return 'Create an account'
      if (loginStep.value === 'forgot') return 'Reset your password'
      return audience.value ? 'Sign in with ScotDance.app' : 'Sign in to ScotDance.app'
    case 'continue':
      return 'Sign in with ScotDance.app'
    case 'pick':
      return 'Which competition?'
    case 'destination':
      return `Send to ${destination.value?.name}`
    case 'unavailable':
      return 'This competition is unavailable'
    case 'sent':
      return `Sent to ${sent.value?.name}`
    case 'unreadable':
      return mode.value === 'signIn' ? 'This didn’t come through' : 'This list didn’t come through'
    default:
      return 'Send to ScotDance.app'
  }
})

// Tap a competition: in its inbox, then its Import dancers in a new tab
// (the tap lets it open), where the usual preview checks it before saving.
const sending = ref<string | null>(null)
const sendError = ref<string | null>(null)
async function send(c: Option) {
  if (!item.value || !auth.uid || sending.value) return
  sending.value = c.id
  sendError.value = null
  try {
    // The sheet may have been open while its admin was removed.
    if ((await get(dataRef(`users:permissions/${auth.uid}/competitions/${c.id}`))).val() !== true) {
      throw new Error('permission-denied')
    }
    const key = await sendToInbox(auth.uid, { ...item.value, competitionId: c.id })
    const url = `${location.origin}/competitions/${encodeURIComponent(c.id)}/manage/dancers/import?inbox=${encodeURIComponent(key)}`
    const tab = window.open(url, '_blank')
    if (tab) tab.opener = null
    sent.value = { name: c.name, url, tabOpened: !!tab }
    tell({ type: 'sent', competitionId: c.id, competitionName: c.name, url })
  } catch (error) {
    sendError.value = error instanceof Error && /permission/.test(error.message)
      ? 'You no longer manage this competition. Sign in with an account that does.'
      : 'That didn’t send. Check your connection and try again.'
  } finally {
    sending.value = null
  }
}

const addUrl = `${location.origin}/competitions/add`

// For a tool: who you are, as a pass it can check (never this site's own
// sign-in). Right after signing in here it carries on by itself, the Sign in
// button still busy, so nothing else shows before the sheet closes; someone
// already signed in taps Continue. Connect is the account portal itself and
// reuses the existing login without a second confirmation.
const passing = ref(false)
const handingOff = ref(false)
async function continueToTool() {
  if (!audience.value || !auth.user || passing.value) return
  passing.value = true
  passError.value = null
  try {
    const toolPass = httpsCallable<{ audience: PassAudience }, { pass: string }>(functions, 'toolPass')
    // Only the account portal receives the central identity token. Other tools keep scoped passes.
    const data = audience.value === 'connect'
      ? { pass: await auth.user.getIdToken(true) }
      : (await toolPass({ audience: audience.value })).data
    tell({
      type: 'signedIn',
      pass: data.pass,
      uid: auth.user.uid,
      email: auth.user.email ?? null,
      name: me.displayName ?? auth.user.displayName ?? null,
    })
    open.value = false
  } catch {
    passError.value = 'That didn’t work. Check your connection and try again.'
    handingOff.value = false
  } finally {
    passing.value = false
  }
}
// Signed in here just now (signed out before, not still loading): carry on.
watch(
  () => auth.user,
  (now, before) => {
    if (!now || before !== null || !audience.value || unreadable.value) return
    handingOff.value = true
    void continueToTool()
  },
  { flush: 'sync' },
)
watch(
  () => open.value && auth.authReady && !!auth.user && audience.value === 'connect' && !unreadable.value,
  (reuseAccount) => {
    if (!reuseAccount) return
    handingOff.value = true
    void continueToTool()
  },
)
</script>

<template>
  <Dialog
    v-if="embedded"
    :open="open"
    :morph="false"
    variant="sheet"
    size="md"
    @close="open = false"
    @closed="tell({ type: 'closed' })"
  >
    <template #header>
      <div class="flex items-center gap-3">
        <LogoMark frame="circle" class="bg-primary-fill size-10 shrink-0 rounded-full text-white" />
        <div class="min-w-0">
          <h2 class="text-title">{{ title }}</h2>
          <p v-if="toolName && audience !== 'connect' && step !== 'unreadable'" class="text-muted-foreground text-sm">
            {{ toolName }} gets {{ toolGets }}.
          </p>
          <p v-else-if="summary && step !== 'sent' && step !== 'unreadable'" class="text-muted-foreground truncate text-sm">
            {{ summary }}
          </p>
        </div>
      </div>
    </template>

    <div class="p-4 pb-[calc(1.5rem+var(--safe-bottom))]">
      <div v-if="step === 'loading'" class="flex justify-center py-10" role="status" aria-label="Loading">
        <LoaderCircle class="text-muted-foreground size-6 animate-spin" />
      </div>

      <LoginForm v-else-if="step === 'signin'" v-model:step="loginStep" :holding="handingOff" />

      <div v-else-if="step === 'continue'" class="space-y-3">
        <div class="flex justify-center"><MeAvatar size="lg" /></div>
        <!-- Names aren't unique: show which account this is -->
        <p v-if="me.displayName && me.email" class="text-muted-foreground text-callout text-center">Signed in as {{ me.email }}</p>
        <Button variant="primary" size="lg" block :busy="passing" @click="continueToTool">
          Continue as {{ me.displayName || me.email }}
        </Button>
        <p v-if="passError" class="text-destructive text-callout font-medium" role="alert">{{ passError }}</p>
        <AsyncButton type="button" class="text-primary press-row text-callout block h-11 w-full rounded-full font-semibold" @click="auth.signOut()">
          Use another account
        </AsyncButton>
      </div>

      <div v-else-if="step === 'destination' && destination" class="space-y-4">
        <p class="text-muted-foreground text-callout">The dancers go to Import dancers, where you check them before saving.</p>
        <Button variant="primary" size="lg" block :busy="!!sending" @click="send(destination)">Review dancers in {{ destination.name }}</Button>
        <p v-if="sendError" class="text-destructive text-callout" role="alert">{{ sendError }}</p>
        <AsyncButton type="button" class="text-primary press text-callout font-semibold" @click="auth.signOut()">Use another account</AsyncButton>
      </div>

      <EmptyState
        v-else-if="step === 'unavailable'" size="inline" scott title="This competition is unavailable"
        description="It may have been removed, or this account no longer manages it. Your list has not been sent elsewhere.">
        <Button variant="primary" @click="auth.signOut()">Use another account</Button>
      </EmptyState>

      <div v-else-if="step === 'pick'" class="space-y-5">
        <section v-for="list in lists" :key="list.label" class="space-y-1.5">
          <h3 class="text-section">{{ list.label }}</h3>
          <ul class="rows-engraved -mx-4 [--inset:4.5rem] [--inset-end:1rem]">
            <li v-for="c in list.rows" :key="c.id">
              <AsyncButton
                type="button"
                class="press-row focus-inset flex min-h-16 w-full items-center gap-3 py-2.5 pr-3 pl-4 text-left disabled:opacity-(--disabled-opacity)"
                :disabled="!!sending && sending !== c.id"
                :aria-busy="sending === c.id || undefined"
                @click="send(c)"
              >
                <DateTile :date="c.date" :today="isSameDay(c.date)" />
                <span class="min-w-0 flex-1">
                  <span class="line-clamp-2 text-base leading-snug font-semibold">{{ c.name }}</span>
                  <span v-if="c.location" class="text-muted-foreground block truncate text-sm">{{ c.location }}</span>
                </span>
                <LoaderCircle v-if="sending === c.id" class="text-muted-foreground size-5 shrink-0 animate-spin" />
                <ChevronRight v-else class="text-muted-foreground size-5 shrink-0" />
              </AsyncButton>
            </li>
          </ul>
        </section>
        <p v-if="sendError" class="text-destructive text-callout font-medium" role="alert">{{ sendError }}</p>
        <p class="text-muted-foreground text-sm">
          It goes to its Import dancers, to check before saving. Signed in as {{ me.email }}.
          <AsyncButton type="button" class="text-primary press font-semibold" @click="auth.signOut()">Not you?</AsyncButton>
        </p>
      </div>

      <EmptyState
        v-else-if="step === 'none'"
        size="inline"
        scott
        title="No competitions to send to yet"
        description="Add yours to ScotDance.app, then send your dancers to it."
      >
        <Button variant="primary" :href="addUrl" target="_blank" rel="noopener">Add a competition</Button>
        <AsyncButton type="button" class="text-primary press text-callout font-semibold" @click="auth.signOut()">
          Use another account
        </AsyncButton>
      </EmptyState>

      <div v-else-if="step === 'sent' && sent" class="flex flex-col items-center gap-4 pt-2 text-center">
        <span class="bg-done-foreground/15 flex size-14 items-center justify-center rounded-full" aria-hidden="true">
          <Check class="text-done-foreground size-7" stroke-width="2.6" />
        </span>
        <p class="text-base">
          {{
            sent.tabOpened
              ? 'Its Import dancers is open in a new tab. Check the dancers there, then save.'
              : 'Open its Import dancers to check the dancers, then save.'
          }}
        </p>
        <div class="w-full space-y-2">
          <Button v-if="!sent.tabOpened" variant="primary" size="lg" block :href="sent.url" target="_blank" rel="noopener">
            Open Import dancers
          </Button>
          <Button :variant="sent.tabOpened ? 'primary' : 'secondary'" size="lg" block @click="open = false">Done</Button>
        </div>
      </div>

      <div v-else-if="step === 'unreadable'" class="space-y-4">
        <p class="text-base">
          {{
            mode === 'signIn'
              ? 'Try again from the tool you came from.'
              : 'Try sending it again. If it still doesn’t come through, download the file and import it in ScotDance.app.'
          }}
        </p>
        <Button variant="primary" size="lg" block @click="open = false">Close</Button>
      </div>
    </div>
  </Dialog>

  <!-- Opened on its own, not from a tool. -->
  <main v-else class="flex min-h-svh items-center justify-center">
    <EmptyState
      scott
      title="Send to ScotDance.app"
      description="This opens from your organiser tools, like Splits, to send your work to a competition."
    >
      <Button variant="primary" href="/">Go to ScotDance.app</Button>
    </EmptyState>
  </main>
</template>

<style>
/* No app bars here: dialogs centre in the whole window. */
:root:root {
  --chrome-top: var(--safe-top);
  --chrome-bottom: var(--safe-bottom);
}
</style>
