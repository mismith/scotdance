/**
 * Where the app's own errors go. They wait here until Sentry (lib/sentry.ts) has
 * loaded, after the app is up, so it never slows start-up; in dev, tests and
 * previews nothing ever loads and nothing is sent. Free of imports, so
 * anything can report without pulling Sentry in.
 */
export type ErrorDetails = Record<string, string | string[]>
type Send = (error: unknown, details?: ErrorDetails) => void

const MOST_WAITING = 20
let send: Send | null = null
let waiting: Array<Parameters<Send>> = []

export function reportError(error: unknown, details?: ErrorDetails) {
  if (send) send(error, details)
  else if (waiting.length < MOST_WAITING) waiting.push([error, details])
}

const onError = (e: ErrorEvent) => reportError(e.error ?? e.message)
const onRejection = (e: PromiseRejectionEvent) => reportError(e.reason)

/** Catch what nothing else does, until Sentry's own handlers take over. */
export function watchEarlyErrors() {
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onRejection)
}

/** Sentry is ready: send what waited, then everything from here on. */
export function sendErrorsTo(to: Send) {
  window.removeEventListener('error', onError)
  window.removeEventListener('unhandledrejection', onRejection)
  send = to
  for (const args of waiting) to(...args)
  waiting = []
}

// A saved path without its ids: competitions:data/-Ok…/dancers/-Op…/number becomes competitions:data/*/dancers/*/number.
export const pathShape = (path: string) =>
  path
    .split('/')
    .map((part) => (/^-[\w-]{19}$|^[A-Za-z0-9]{28}$/.test(part) ? '*' : part))
    .join('/')
