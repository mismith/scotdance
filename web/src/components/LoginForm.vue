<script setup lang="ts">
import { nextTick, ref, useId } from 'vue'
import { Check, Eye, EyeOff } from '@lucide/vue'
import { offerToSavePassword, savedPassword, type SavedPassword } from '@/lib/savedPassword'
import { useAuthStore } from '@/stores/auth'
import Button from '@/components/ui/Button.vue'

// The sign-in form itself, wherever sign-in is asked for: the app's sign-in
// sheet (LoginDialog) and the page organisers' other tools open (connect).
// Email and password, as in v3, the same in the browser and the apps; phones
// fill both in from their saved passwords (with Face ID or a fingerprint).
// Whoever shows it titles it by `step`.
export type LoginStep = 'signin' | 'register' | 'forgot'

// `holding` keeps the button busy after signing in, while whoever shows it
// finishes the job (the connect sheet handing a tool its pass).
withDefaults(defineProps<{ benefits?: string[]; holding?: boolean }>(), {
  benefits: () => [],
  holding: false,
})
const step = defineModel<LoginStep>('step', { default: 'signin' })

const auth = useAuthStore()
const email = ref('')
const password = ref('')
const passwordVisible = ref(false)
const passwordId = useId()
const errorId = useId()
const busy = ref(false)
const errorMessage = ref<string | null>(null)
const infoMessage = ref<string | null>(null)

// What the form asks fades in as it changes, so two forms never show at once.
const formEl = ref<HTMLFormElement | null>(null)
async function go(next: LoginStep, animate = true) {
  step.value = next
  errorMessage.value = null
  infoMessage.value = null
  passwordVisible.value = false
  if (!animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  await nextTick()
  formEl.value?.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: 200,
    easing: 'ease-out',
  })
}

// In the iPhone app, a saved password is offered as sign-in opens. Picking it signs in.
let saved: SavedPassword | null = null
async function offerSaved() {
  const picked = await savedPassword()
  if (!picked || step.value !== 'signin') return
  saved = picked
  email.value = picked.email
  password.value = picked.password
  await nextTick()
  await submit()
}

defineExpose({
  /** Back to a fresh sign-in, as when the form is shown again. */
  reset: () => {
    password.value = ''
    return go('signin', false)
  },
  offerSaved,
})

function friendly(e: unknown): string {
  const code = (e as { code?: string })?.code ?? ''
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'That email and password don’t match. Check them, or choose “Forgot your password?”'
    case 'auth/email-already-in-use':
      return 'That email already has an account. Choose “Back to sign in” to use its password.'
    case 'auth/too-many-requests':
      return 'Too many tries for now. Wait a few minutes, then try again.'
    case 'auth/weak-password':
      return 'Choose a password with at least 6 characters.'
    case 'auth/invalid-email':
      return 'That email address doesn’t look right. Check it for typos.'
    case 'auth/network-request-failed':
      return 'No connection. Check your signal and try again.'
    default:
      return 'Sign-in didn’t work. Try again.'
  }
}

async function submit() {
  if (busy.value) return
  // Password managers may fill the DOM without emitting Vue's input event.
  if (formEl.value) {
    const fields = new FormData(formEl.value)
    email.value = String(fields.get('email') ?? '').trim()
    password.value = String(fields.get('password') ?? '')
  }
  errorMessage.value = null
  infoMessage.value = null
  busy.value = true
  try {
    if (step.value === 'signin') await auth.signInWithEmail(email.value, password.value)
    else if (step.value === 'register')
      await auth.registerWithEmail(email.value, password.value)
    else {
      await auth.resetPassword(email.value)
      infoMessage.value = `A reset link is on its way to ${email.value}.`
      return
    }
    const login = { email: email.value, password: password.value }
    if (login.email !== saved?.email || login.password !== saved.password) offerToSavePassword(login)
  } catch (e) {
    errorMessage.value = friendly(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <!-- Fields first: with the keyboard up, only the top of the sheet shows. -->
  <form ref="formEl" class="space-y-3" @submit.prevent="submit">
    <label class="block space-y-1.5">
      <span class="text-callout font-medium">Email address</span>
      <input
        v-model="email"
        type="email"
        name="email"
        autocomplete="username"
        inputmode="email"
        required
        :aria-invalid="errorMessage ? 'true' : undefined"
        :aria-describedby="errorMessage ? errorId : undefined"
        class="field h-12 w-full rounded-xl px-3 text-base"
      />
    </label>

    <!-- Not one <label>: the Show button inside it would join the field's name. -->
    <div v-if="step !== 'forgot'" class="space-y-1.5">
      <label :for="passwordId" class="text-callout block font-medium">{{
        step === 'register' ? 'Choose a password' : 'Password'
      }}</label>
      <span class="relative block">
        <input
          :id="passwordId"
          v-model="password"
          :type="passwordVisible ? 'text' : 'password'"
          name="password"
          :autocomplete="step === 'register' ? 'new-password' : 'current-password'"
          required
          :aria-invalid="errorMessage ? 'true' : undefined"
          :aria-describedby="errorMessage ? errorId : undefined"
          class="field h-12 w-full rounded-xl pr-24 pl-3 text-base"
        />
        <button
          type="button"
          class="text-primary press absolute top-1/2 right-1 flex h-10 -translate-y-1/2 items-center gap-1 rounded-full px-3 text-sm font-semibold"
          :aria-label="passwordVisible ? 'Hide password' : 'Show password'"
          :aria-pressed="passwordVisible"
          @click="passwordVisible = !passwordVisible"
        >
          <component
            :is="passwordVisible ? EyeOff : Eye"
            class="size-4"
            aria-hidden="true"
          />
          {{ passwordVisible ? 'Hide' : 'Show' }}
        </button>
      </span>
    </div>

    <p
      v-if="errorMessage"
      :id="errorId"
      class="text-destructive text-callout font-medium"
      role="alert"
    >
      {{ errorMessage }}
    </p>
    <p
      v-if="infoMessage"
      class="text-done-foreground text-callout font-medium"
      role="status"
    >
      {{ infoMessage }}
    </p>

    <Button type="submit" variant="primary" size="lg" block :busy="busy || holding">
      <template v-if="step === 'signin'">Sign in</template>
      <template v-else-if="step === 'register'">Create account</template>
      <template v-else>Send reset link</template>
    </Button>

    <div class="text-callout space-y-1 text-center">
      <template v-if="step === 'signin'">
        <button
          type="button"
          class="text-primary press-row block h-11 w-full rounded-full font-semibold"
          @click="go('forgot')"
        >
          Forgot your password?
        </button>
        <button
          type="button"
          class="text-primary press-row block h-11 w-full rounded-full font-semibold"
          @click="go('register')"
        >
          New here? Create an account
        </button>
      </template>
      <button
        v-else
        type="button"
        class="text-primary press-row h-11 rounded-full px-4 font-semibold"
        @click="go('signin')"
      >
        Back to sign in
      </button>
    </div>

    <ul v-if="step === 'signin' && benefits.length" class="space-y-2 border-t pt-4">
      <li v-for="b in benefits" :key="b" class="flex gap-2.5 text-base">
        <Check class="text-done-foreground mt-0.5 size-5 shrink-0" stroke-width="2.6" />
        {{ b }}
      </li>
    </ul>
  </form>
</template>
