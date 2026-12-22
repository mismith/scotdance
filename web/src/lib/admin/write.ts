import { computed, reactive } from 'vue'
import { push, ref as dbRef, update } from 'firebase/database'
import { database } from '@/firebase'
import { pathShape, reportError } from '@/lib/errors'
import { connected } from '@/lib/offline'
import { demoOpen, isDemoPath, writeDemo } from '@/lib/demo/store'

// Every admin change goes through `write`. Changes need a connection: there
// is deliberately no offline queue for admin edits (reconciling edits made
// offline causes worse problems than it solves). While offline, editing
// controls are disabled and `write` refuses with a clear message.

const NAMESPACE = import.meta.env.VITE_FIREBASE_DATA_NAMESPACE || 'production'

export class OfflineError extends Error {
  constructor() {
    super('You’re offline. Changes can’t be saved until you’re back online.')
  }
}

/** How long a save can go unanswered before it's called stalled: the signal's there, but nothing's getting through. */
const STALL_MS = 10_000

export const saveState = reactive({
  pending: 0,
  /** How many of those have stalled. They still save if the signal comes back while the page is open. */
  stalled: 0,
  lastSavedAt: null as number | null,
  error: null as string | null,
})

/** Editing is possible right now (connected to the database, or in the demo, which doesn't need it). */
export const canEdit = computed(() => connected.value || demoOpen.value)

export function friendlyError(e: unknown): string {
  if (e instanceof OfflineError) return e.message
  // A callable that said why, in a sentence (functions' HttpsError): say that.
  const code = (e as { code?: unknown })?.code
  if (typeof code === 'string' && code.startsWith('functions/') && e instanceof Error && / .*[.?]$/.test(e.message)) return e.message
  const raw = e instanceof Error ? e.message : String(e)
  if (/permission.denied/i.test(raw)) return 'You don’t have permission to change this.'
  return 'That change didn’t save. Check your connection and try again.'
}

/** A new database key, made on the device (no network needed). */
export function newKey(): string {
  return push(dbRef(database, NAMESPACE)).key as string
}

// RTDB rejects `undefined`; an empty string means "clear this field".
const clean = (value: unknown) => (value === undefined || value === '' ? null : value)

/**
 * Entries one save may touch. The database refuses a save that would set off
 * more than 1,000 functions, and each entry sets off up to four (a staff
 * member: its judge and piper profiles, staff sync, the changed stamp).
 */
const BATCH = 200

/** The paths split into saves of at most BATCH entries each, an entry's paths kept together. */
function batches(paths: Record<string, unknown>): Array<Record<string, unknown>> {
  const byEntry = new Map<string, Record<string, unknown>>()
  for (const [path, value] of Object.entries(paths)) {
    const entry = path.split('/').slice(0, 5).join('/')
    byEntry.set(entry, { ...byEntry.get(entry), [path]: value })
  }
  const entries = [...byEntry.values()]
  const out: Array<Record<string, unknown>> = []
  for (let i = 0; i < entries.length; i += BATCH) out.push(Object.assign({}, ...entries.slice(i, i + BATCH)))
  return out
}

// Leaving the page loses a save that hasn't got through, so the browser asks first.
const askBeforeLeaving = (e: BeforeUnloadEvent) => e.preventDefault()

/**
 * Apply a multi-path update, with paths relative to the data namespace
 * (e.g. `competitions:data/{id}/dancers/{dancerId}/firstName`). All paths in
 * one call save together or not at all, except past BATCH entries (a big
 * import, a cleanup): those save a batch at a time, so a failure part way
 * leaves the batches before it saved.
 */
export async function write(updates: Record<string, unknown>): Promise<void> {
  // The demo competition's never leave this browser (lib/demo/store).
  const paths = Object.keys(updates)
  if (paths.some(isDemoPath)) {
    if (!paths.every(isDemoPath)) throw new Error('A change can’t be part demo, part real.')
    writeDemo(Object.fromEntries(Object.entries(updates).map(([path, value]) => [path, clean(value)])))
    saveState.error = null
    saveState.lastSavedAt = Date.now()
    return
  }
  if (!connected.value) {
    const err = new OfflineError()
    saveState.error = err.message
    throw err
  }
  const prefixed: Record<string, unknown> = {}
  for (const [path, value] of Object.entries(updates)) prefixed[`${NAMESPACE}/${path}`] = clean(value)
  if (!Object.keys(prefixed).length) return
  if (!saveState.pending) addEventListener('beforeunload', askBeforeLeaving)
  saveState.pending += 1
  saveState.error = null
  let stalled = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const settle = () => {
    clearTimeout(timer)
    if (stalled) saveState.stalled -= 1
    stalled = false
  }
  try {
    for (const batch of batches(prefixed)) {
      timer = setTimeout(() => {
        stalled = true
        saveState.stalled += 1
      }, STALL_MS)
      await update(dbRef(database), batch)
      settle()
    }
    saveState.lastSavedAt = Date.now()
  } catch (e) {
    console.warn('[admin] save failed', e, Object.keys(updates))
    reportError(e, { saving: [...new Set(Object.keys(updates).map(pathShape))].slice(0, 10) })
    saveState.error = friendlyError(e)
    throw e
  } finally {
    settle()
    saveState.pending -= 1
    if (!saveState.pending) removeEventListener('beforeunload', askBeforeLeaving)
  }
}
