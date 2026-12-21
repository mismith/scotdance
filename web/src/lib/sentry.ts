import * as Sentry from '@sentry/capacitor'
import { onAuthStateChanged } from 'firebase/auth'
import { auth } from '@/firebase'
import { sendErrorsTo } from '@/lib/errors'
import { isNative, platform } from '@/lib/native'
import { version } from '../../package.json'

/**
 * Errors and crashes to Sentry, on the web and in the apps (native crashes
 * too). What's sent is in docs/errors.md: the error, the page's path, the
 * device, app version and signed-in uid. Never a query string (it holds what
 * people type, often a dancer's name), what was tapped or logged, requests, or
 * a recording of the screen.
 */

// Public by design (it only lets an app send errors), like the Firebase config.
const DSN = 'https://99f89e740ab12cf943132e87b5a3a1b3@o4512641750663168.ingest.us.sentry.io/4512641767899136'

// The site's own addresses. A local build or a copy of this public repo sends nothing.
const SITES = ['scotdance.app', 'next.scotdance.app']

// The connection dropping (often, at a venue) isn't a bug, and neither is a
// browser reporting that a resize took two frames.
const NOT_BUGS = [
  /failed to fetch/i,
  /load failed/i,
  /networkerror/i,
  /network request failed/i,
  /auth\/network-request-failed/,
  /importing a module script failed/i,
  /client is offline/i,
  /ResizeObserver loop/,
]

/** An address or path without its query or hash. */
export const withoutQuery = (url: string) => url.replace(/[?#].*$/, '')

export function scrubEvent<T extends Sentry.Event>(event: T): T {
  if (event.request) event.request = event.request.url ? { url: withoutQuery(event.request.url) } : undefined
  if (event.transaction) event.transaction = withoutQuery(event.transaction)
  // What a timer or listener was called with, which Sentry adds by itself.
  delete event.extra?.arguments
  return event
}

/** Only which pages came before, never what was tapped, typed, fetched or logged. */
export function scrubBreadcrumb(crumb: Sentry.Breadcrumb): Sentry.Breadcrumb | null {
  if (crumb.category !== 'navigation') return null
  const { from, to } = crumb.data ?? {}
  return {
    ...crumb,
    message: undefined,
    data: { from: withoutQuery(String(from ?? '')), to: withoutQuery(String(to ?? '')) },
  }
}

export function startSentry() {
  if (!DSN || (!isNative && !SITES.includes(window.location.hostname))) return
  Sentry.init({
    dsn: DSN,
    release: `scotdance@${version}`,
    environment: window.location.hostname === 'next.scotdance.app' ? 'next' : 'production',
    initialScope: { tags: { platform } },
    sendDefaultPii: false,
    ignoreErrors: NOT_BUGS,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
    // The apps' native half would add its own trail (requests, taps) without asking scrubBreadcrumb, so there's none there.
    ...(isNative && { maxBreadcrumbs: 0 }),
    // Errors and crashes only: no visits counted, and no reports of a slow moment or a full memory.
    enableAutoSessionTracking: false,
    enableAppHangTracking: false,
    enableWatchdogTerminationTracking: false,
  })
  onAuthStateChanged(auth, (user) => Sentry.setUser(user ? { id: user.uid } : null))
  sendErrorsTo((error, details) => void Sentry.captureException(error, details && { extra: details }))
}
