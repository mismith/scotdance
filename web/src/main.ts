import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createHead } from '@unhead/vue/client'
import { VueFire, VueFireAuthOptionsFromAuth, VueFireDatabaseOptionsAPI } from 'vuefire'

import App from './App.vue'
import { router } from './router'
import { auth, firebaseApp, useEmulators } from './firebase'
import { vTapFeedback } from './directives/tapFeedback'
import { vProximity } from './directives/proximity'
import { isNative, setupNative } from './lib/native'
import { pageLoaded, reading } from './lib/pageLoaded'
import { reportError, watchEarlyErrors } from './lib/errors'
import './lib/deviceTier'
import { clearAlertsOnView, handleNotificationTaps } from './composables/useAlerts'
import './composables/useTheme'
import '@fontsource-variable/atkinson-hyperlegible-next/wght.css'
// Competitor numbers and other figures that line up in columns.
import '@fontsource-variable/atkinson-hyperlegible-mono/wght.css'
import './style.css'

watchEarlyErrors()

const app = createApp(App)

app.use(createPinia())
app.use(createHead())
app.use(router)
app.use(VueFire, {
  firebaseApp,
  // The auth made in firebase.ts (VueFireAuth() would make its own, with the popup helper).
  modules: [VueFireAuthOptionsFromAuth({ auth }), VueFireDatabaseOptionsAPI()],
})

app.directive('tap-feedback', vTapFeedback)
app.directive('proximity', vProximity)
// iOS only applies :active (the press-* states) once a touchstart listener exists.
document.addEventListener('touchstart', () => {}, { passive: true })

app.config.errorHandler = (err, _instance, info) => {
  console.error('[vue:error]', info, err)
  reportError(err, { info })
}

// A page's code failing to load usually means a new version went out: load
// the page afresh to pick it up. Only once a minute, so code that's really
// missing (or a flaky connection) can't reload the app over and over.
const RELOAD_KEY = 'chunk-reload-at'
router.onError((err, to) => {
  const message = err instanceof Error ? err.message : String(err)
  if (
    /Failed to fetch dynamically imported module|Importing a module script failed/i.test(
      message,
    )
  ) {
    let last = 0
    try {
      last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0)
      sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
    } catch {
      /* private mode: reload anyway */
    }
    if (Date.now() - last > 60_000) {
      window.location.assign(to.fullPath)
      return
    }
  }
  console.error('[router:error]', message, err)
  reportError(err, { page: to.path })
})

// The first page's own code counts as part of what it's waiting for.
router.isReady().catch(() => {}).finally(reading())

app.mount('#app')
setupNative(router)
// A tapped notification opens what it's about; ones about the page you're on come off the phone.
handleNotificationTaps((link) => void router.push(link))
clearAlertsOnView(router)
// Page views to Analytics and errors to Sentry, from real builds only. On the web they download once the page has loaded
// (errors before then wait for Sentry, see lib/errors); the apps have them on the phone already, so they start at once.
if (import.meta.env.PROD && !useEmulators) {
  void (isNative ? Promise.resolve() : pageLoaded).then(() => {
    void import('./lib/analytics').then((m) => m.startAnalytics(router)).catch(() => {})
    void import('./lib/sentry').then((m) => m.startSentry()).catch(() => {})
  })
}
