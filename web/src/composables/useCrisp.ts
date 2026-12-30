import { reactive, ref } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { Crisp } from 'crisp-sdk-web'
import { version } from '../../package.json'
import { platform } from '@/lib/native'
import { pageLoaded } from '@/lib/pageLoaded'

import { SCOTDANCE_CRISP_WEBSITE_ID } from '@/lib/crisp'

// SDK lacks a typed equivalent of $crisp.is("session:ongoing") (truthy
// only after the visitor has sent or received at least one message),
// which is exactly the signal we need for launcher visibility. Fall
// through to the raw queue for that one read — `Crisp.configure` still
// sets up window.$crisp, so this remains consistent with SDK lifecycle.
declare global {
  interface Window {
    $crisp?: { is?: (state: string) => boolean }
  }
}

const ongoing = ref(false)
const unread = ref(0)
// Local UI dismissal of our launcher. Persisted because Crisp has no
// concept of our launcher, so we can't lean on its session cookie like
// we do for `ongoing`/`unread`. Auto-clears when an operator replies
// (see the message:received handler below) so a dismissed user can't
// miss a fresh response.
const dismissed = useLocalStorage('crisp-launcher-dismissed', false)

// Opening it loads it, so it's there from the start.
const available = typeof window !== 'undefined'

function sync() {
  ongoing.value = !!window.$crisp?.is?.('session:ongoing')
  unread.value = Crisp.chat.unreadCount() ?? 0
}

let started = false
// To type in once the chat has opened: opening it empties the box.
let draft: string | undefined
let email: string | null | undefined

// Any call to the SDK downloads the chat, so all of it waits for start():
// once the page has loaded (lib/pageLoaded), or when someone opens the chat.
function start() {
  if (started) return
  started = true
  Crisp.configure(SCOTDANCE_CRISP_WEBSITE_ID)

  // Which build each conversation comes from: ideas shared from an early build
  // (useUpdate) show a version ahead of the stores.
  Crisp.session.setData({ version, platform })
  if (email) Crisp.user.setEmail(email)

  // Crisp's default launcher never shows — SupportLauncher.vue is the
  // only visible chat affordance.
  Crisp.chat.hide()

  // Subscribe to every event that can change session state or unread
  // count. Each handler just re-reads from Crisp's source of truth.
  Crisp.message.onMessageReceived(() => { sync(); dismissed.value = false })
  Crisp.message.onMessageSent(() => sync())
  Crisp.chat.onChatOpened(() => {
    sync()
    dismissed.value = false
    if (draft) Crisp.message.setMessageText(draft)
    draft = undefined
  })
  // When the user minimises Crisp's panel, re-hide so its default bubble
  // doesn't linger over our floating chrome.
  Crisp.chat.onChatClosed(() => { Crisp.chat.hide(); sync() })

  // Sync initial state once Crisp finishes loading the session. Without
  // this, refreshing a page mid-conversation wouldn't surface the launcher
  // until the next message event.
  Crisp.session.onLoaded(() => sync())
}
void pageLoaded.then(start)

/** Opens the chat, with `text` typed in for them to finish and send. */
function open(text?: string) {
  draft = text
  start()
  // chat.show() un-suppresses the widget (we hid it above to suppress
  // Crisp's default launcher). chat.open() then maximises the panel.
  Crisp.chat.show()
  Crisp.chat.open()
  dismissed.value = false
}

function dismiss() {
  Crisp.chat.close()
  Crisp.chat.hide()
  dismissed.value = true
}

function setUserEmail(value: string | null | undefined) {
  email = value
  if (started && email) Crisp.user.setEmail(email)
}

const state = reactive({
  available,
  ongoing,
  unread,
  dismissed,
  open,
  dismiss,
  setUserEmail,
})

export function useCrisp() {
  return state
}
