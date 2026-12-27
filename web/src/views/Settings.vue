<script setup lang="ts">
import AsyncButton from '@/components/AsyncButton.vue'
import { computed, ref, useId } from 'vue'
import { Bell, BellOff, BellRing, ClipboardCheck, History, Smartphone, Sun } from '@lucide/vue'
import { useRoute } from 'vue-router'
import AppBar from '@/components/nav/AppBar.vue'
import Segmented from '@/components/ui/Segmented.vue'
import Switch from '@/components/ui/Switch.vue'
import { useScrolledPast } from '@/composables/useScrolledPast'
import { usePageTitle } from '@/composables/usePageTitle'
import { useTheme, type Theme } from '@/composables/useTheme'
import { ALERT_KINDS, useAlerts } from '@/composables/useAlerts'
import { useCheckEmails } from '@/composables/useCheckEmails'
import { platform } from '@/lib/native'
import { useAuthStore } from '@/stores/auth'
import { useMeStore } from '@/stores/me'
import { clearDeviceHistory } from '@/lib/deviceHistory'
import { confirm, toast } from '@/lib/admin/feedback'
import { isNative } from '@/lib/native'

// Settings: alerts, appearance and this device. Account details and signing
// out live on the Account page; help, questions and fine print are on About.
usePageTitle(['Settings'])

const alerts = useAlerts()
const auth = useAuthStore()
// Notifications need an account (they're for your dancers) and a phone.
async function setPush(on: boolean) {
  if (!auth.isSignedIn) return auth.openLogin({ reason: 'account' })
  if (!on) {
    await alerts.turnOff()
    return
  }
  const state = await alerts.turnOn()
  if (state === 'blocked') toast('Notifications are off for ScotDance in your phone’s settings.')
  else if (state === 'failed') toast('Notifications couldn’t be turned on. Try again in a moment.')
}
const pushHint = computed(() => {
  if (!auth.isSignedIn) return 'Sign in to get them for your dancers'
  if (alerts.push.value === 'blocked')
    return platform === 'android' ? 'Off for ScotDance in your phone’s settings. Turn them on under Apps › ScotDance › Notifications.' : 'Off for ScotDance in your iPhone’s settings. Turn them on under Settings › ScotDance › Notifications.'
  if (alerts.push.value === 'on') return 'On for this phone, even with ScotDance closed'
  return 'When dancers are listed, the morning of, and results, even with ScotDance closed'
})
const pushId = useId()

// Emails to the people who run competitions. The link in them (?checks) shows
// the switch signed out too, so it can ask them to sign in.
const me = useMeStore()
const route = useRoute()
const checks = useCheckEmails()
const showChecks = computed(() => me.canManageAny || 'checks' in route.query)
const checksId = useId()
function setChecks(on: boolean) {
  if (!auth.isSignedIn) return auth.openLogin({ reason: 'account' })
  void checks.set(on)
}

const { theme } = useTheme()
const titleEl = ref<HTMLElement | null>(null)
const scrolledPast = useScrolledPast(titleEl)

const THEMES: Array<{ value: Theme; label: string }> = [
  { value: 'auto', label: 'Automatic' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

const alertsId = useId()

// One row anatomy (as in the More menu): icon, label, then whatever ends it.
const rowClass =
  'press-row focus-inset flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left [&>svg]:size-5 [&>svg]:shrink-0'

// Everything this device remembers of where you've been (lib/deviceHistory),
// so a shared or borrowed phone can be tidied in one go.
async function clearHistory() {
  const ok = await confirm({
    title: 'Clear history on this device?',
    message: 'Recent searches, recently viewed, and the copies kept for offline use. Your account, your favourites, and your settings stay.',
    confirmLabel: 'Clear history',
    destructive: true,
  })
  if (!ok) return
  await clearDeviceHistory()
  toast('History cleared')
}
</script>

<template>
  <div class="flex flex-1 flex-col pb-[calc(var(--chrome-bottom)+1.5rem)]">
    <AppBar title="Settings" :show-title="scrolledPast" :fallback="{ to: { name: 'home' }, label: 'Home' }" />

    <main class="mx-auto w-full max-w-3xl space-y-5 px-4 pt-[calc(var(--chrome-top)+0.25rem)]">
      <header ref="titleEl" class="pt-1.5">
        <h1 class="text-hero">Settings</h1>
      </header>

      <!-- Alerts -->
      <section class="space-y-2">
        <h2 class="text-section">Notifications</h2>
        <div class="rows-engraved -mx-4 [--inset:3rem] [--inset-end:1rem]">
          <!-- Notifications, in the apps: on for this phone, then which kinds
               (those go with your account, so every phone you use agrees), on a
               guide line from its icon as in the sidebar (nav/SidebarBranch). -->
          <div v-if="alerts.push.value !== 'unavailable'">
            <label :for="pushId" :class="rowClass">
              <component :is="alerts.push.value === 'blocked' ? BellOff : BellRing" class="text-primary" />
              <span class="min-w-0 flex-1">
                <span :id="`${pushId}-label`" class="block text-base font-medium">Push notifications</span>
                <span :id="`${pushId}-hint`" class="text-muted-foreground block text-sm">{{ pushHint }}</span>
              </span>
              <Switch
                :id="pushId"
                :model-value="alerts.push.value === 'on'"
                :disabled="alerts.busy.value || alerts.push.value === 'blocked'"
                :aria-labelledby="`${pushId}-label`"
                :aria-describedby="`${pushId}-hint`"
                @update:model-value="setPush"
              />
            </label>
            <Transition
              enter-active-class="transition-[grid-template-rows,opacity] duration-(--dur-base) ease-snappy"
              enter-from-class="grid-rows-[0fr] opacity-0"
              enter-to-class="grid-rows-[1fr]"
              leave-active-class="transition-[grid-template-rows,opacity] duration-(--dur-quick) ease-exit"
              leave-from-class="grid-rows-[1fr]"
              leave-to-class="grid-rows-[0fr] opacity-0"
            >
              <div v-if="alerts.push.value === 'on'" class="grid">
                <div class="min-h-0 overflow-hidden">
                  <ul class="mb-3 ml-[1.5625rem] border-foreground/15 border-l-2" aria-label="Which notifications">
                    <li v-for="k in ALERT_KINDS" :key="k.id">
                      <label :for="`${pushId}-${k.id}`" class="press-row focus-inset flex min-h-14 w-full items-center gap-3 py-2 pr-4 pl-[1.3125rem] text-left">
                        <span class="min-w-0 flex-1">
                          <span :id="`${pushId}-${k.id}-label`" class="block text-base font-medium">{{ k.label }}</span>
                          <span class="text-muted-foreground block text-sm">{{ k.hint }}</span>
                        </span>
                        <Switch :id="`${pushId}-${k.id}`" v-model="alerts.kinds[k.id].value" :aria-labelledby="`${pushId}-${k.id}-label`" />
                      </label>
                    </li>
                  </ul>
                </div>
              </div>
            </Transition>
          </div>

          <!-- The whole row toggles: the label is for the switch. -->
          <label :for="alertsId" :class="rowClass">
            <Bell class="text-primary" />
            <span class="min-w-0 flex-1">
              <span :id="`${alertsId}-label`" class="block text-base font-medium">{{ alerts.push.value === 'unavailable' ? 'Live results' : 'While the app is open' }}</span>
              <span :id="`${alertsId}-hint`" class="text-muted-foreground block text-sm">{{ alerts.push.value === 'unavailable' ? 'A banner when one of your dancers places, while ScotDance.app is open' : 'A banner when one of your dancers places' }}</span>
            </span>
            <Switch
              :id="alertsId"
              v-model="alerts.enabled.value"
              :aria-labelledby="`${alertsId}-label`"
              :aria-describedby="`${alertsId}-hint`"
            />
          </label>
        </div>
        <p v-if="alerts.push.value === 'unavailable'" class="text-muted-foreground flex items-start gap-2 px-1 text-sm">
          <Smartphone class="mt-0.5 size-4 shrink-0" aria-hidden="true" /> The ScotDance app for iPhone and Android can also send these as notifications, even when it’s closed.
        </p>
      </section>

      <!-- Emails, for the people who run competitions -->
      <section v-if="showChecks" class="space-y-2">
        <h2 class="text-section">Emails</h2>
        <div class="rows-engraved -mx-4 [--inset:3rem] [--inset-end:1rem]">
          <label :for="checksId" :class="rowClass">
            <ClipboardCheck class="text-primary" />
            <span class="min-w-0 flex-1">
              <span :id="`${checksId}-label`" class="block text-base font-medium">Competition checks</span>
              <span :id="`${checksId}-hint`" class="text-muted-foreground block text-sm">{{
                auth.isSignedIn ? 'Before a competition you run if something’s missing, and after it if there are results to finish' : 'Sign in to change this'
              }}</span>
            </span>
            <Switch
              :id="checksId"
              :model-value="checks.on.value"
              :aria-labelledby="`${checksId}-label`"
              :aria-describedby="`${checksId}-hint`"
              @update:model-value="setChecks"
            />
          </label>
        </div>
      </section>

      <!-- Display -->
      <section class="space-y-2">
        <h2 class="text-section">Display</h2>
        <div class="space-y-3 py-1">
          <div class="space-y-1">
            <p class="flex items-center gap-3 text-base font-medium"><Sun class="text-primary size-5" /> Appearance</p>
            <!-- Only the app can follow the phone's text size; a browser has its own zoom. -->
            <p class="text-muted-foreground pl-8 text-sm">
              <template v-if="isNative">Automatic follows your phone. Text size follows your phone’s settings too.</template>
              <template v-else>Automatic follows your device. To make text bigger, zoom in your browser.</template>
            </p>
          </div>
          <Segmented v-model="theme" :options="THEMES" label="Appearance" />
        </div>
      </section>

      <!-- This device -->
      <section class="space-y-2">
        <h2 class="text-section">This device</h2>
        <div class="rows-engraved -mx-4 [--inset:3rem] [--inset-end:1rem]">
          <AsyncButton type="button" :class="rowClass" @click="clearHistory">
            <History class="text-primary" />
            <span class="min-w-0 flex-1">
              <span class="block text-base font-medium">Clear history</span>
              <span class="text-muted-foreground block text-sm">Recent searches, recently viewed, and copies kept for offline use</span>
            </span>
          </AsyncButton>
        </div>
      </section>
    </main>
  </div>
</template>
