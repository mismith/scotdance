import { ref } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { today } from '@/lib/now'

// The demo competition (ADR 0022), at /demo: a made-up one anyone can manage,
// signed in or not. It's kept only in this browser. Everything under its id is
// read and written here instead of the database (lib/offline, lib/admin/write,
// useManagedCompetition), so there's nothing on the server for search, lists,
// profiles, alerts or the old apps to pick up. It starts afresh each day, so
// it's always dancing today.

/** (Not plain `demo`: a real competition from the old app has that id.) */
export const DEMO_ID = 'demo-championship'

/** A page of the demo is open (set by the router). Nothing there needs a connection. */
export const demoOpen = ref(false)

/** They've read its welcome (DemoWelcome) on this device. Starting it again doesn't bring that back. */
export const demoWelcomed = useLocalStorage('demo:welcomed', false)

type Tree = { [key: string]: unknown }
const KEY = 'demo-competition'

/** Whether a database path (from the data namespace down) is the demo's: `competitions/{id}`, `competitions:data/{id}/…`. */
export function isDemoPath(path: string) {
  const [root, id] = path.split('/')
  return id === DEMO_ID && /^competitions(:|$)/.test(root)
}

const day = () =>
  today.value
    .split('-')
    .map((n) => n.padStart(2, '0'))
    .join('-')

// What's in it only loads when it's opened (the router waits for this), so no one else downloads it.
let contents: typeof import('@/lib/demo/data')
export async function loadDemo() {
  contents ??= await import('@/lib/demo/data')
}

function fresh(firstName: string | null = null): Tree {
  const { competition, data } = contents.demoData(day(), firstName)
  return { day: day(), firstName, competitions: { [DEMO_ID]: competition }, 'competitions:data': { [DEMO_ID]: data } }
}

function saved(): Tree | null {
  try {
    const tree = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Tree | null
    return tree?.day === day() ? tree : null
  } catch {
    return null
  }
}

let tree: Tree | null = null
const load = () => (tree ??= saved() ?? fresh())

const isTree = (v: unknown): v is Tree => typeof v === 'object' && v !== null

const at = (path: string) => path.split('/').reduce<unknown>((v, k) => (isTree(v) ? v[k] : undefined), load())
const copy = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)))

/** What the database would keep of a value: nothing empty, and undefined when that leaves nothing. */
function stored(v: unknown): unknown {
  if (v === null || v === undefined) return undefined
  if (Array.isArray(v)) return v.length ? v.map((x) => stored(x) ?? null) : undefined
  if (!isTree(v)) return v
  const kept = Object.entries(v).flatMap(([k, x]) => {
    const s = stored(x)
    return s === undefined ? [] : [[k, s] as const]
  })
  return kept.length ? Object.fromEntries(kept) : undefined
}

/** `node` with the value at `keys` replaced: what's changed is copied, the rest is shared. */
function put(node: unknown, [key, ...rest]: string[], value: unknown): unknown {
  if (key === undefined) return stored(value)
  const next: Tree = isTree(node) ? { ...node } : {}
  const child = put(next[key], rest, value)
  if (child === undefined) delete next[key]
  else next[key] = child
  const keys = Object.keys(next)
  if (!keys.length) return undefined
  // A list stays one, with a gap where something came out.
  if (!Array.isArray(node) || keys.some((k) => !/^\d+$/.test(k))) return next
  return Array.from({ length: Math.max(...keys.map(Number)) + 1 }, (_, i) => next[i] ?? null)
}

const listeners = new Set<() => void>()
function change(next: Tree) {
  tree = next
  for (const tell of [...listeners]) tell()
}
function keep() {
  try {
    localStorage.setItem(KEY, JSON.stringify(tree))
  } catch {
    // Full or blocked: it lasts until the page is closed.
  }
}

// Changed in another tab: Manage in one, the public pages in another.
if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY || !tree) return
    const theirs = saved()
    if (theirs) change(theirs)
  })

/** The value at one of the demo's paths; null when there's nothing there. */
export const readDemo = (path: string): unknown => copy(at(path))

/** The value at one of the demo's paths, now and each time it changes. Returns a function that stops it. */
export function watchDemo(path: string, cb: (value: unknown) => void): () => void {
  let last = at(path)
  const tell = () => {
    const value = at(path)
    if (value === last) return
    last = value
    cb(copy(value))
  }
  listeners.add(tell)
  cb(copy(last))
  return () => void listeners.delete(tell)
}

/** Apply a multi-path update, as the database would (lib/admin/write). */
export function writeDemo(updates: Record<string, unknown>) {
  let next = load()
  for (const [path, value] of Object.entries(updates)) next = put(next, path.split('/'), copy(value)) as Tree
  change(next)
  keep()
}

/** Back to how it began. */
export function restartDemo() {
  change(fresh(load().firstName as string | null))
  keep()
}

/** Their first name, from what their account calls them. Null when there's none to use. */
export function firstNameOf(displayName: string | null | undefined) {
  const first = displayName?.trim().split(/\s+/)[0] ?? ''
  // An initial, a title or an email address isn't one.
  return /^\p{L}[\p{L}’'-]+$/u.test(first) && !/^(the|mr|mrs|ms|miss|dr)$/i.test(first) ? first[0].toUpperCase() + first.slice(1) : null
}

/** Name it after them, unless they've already changed what it's called. */
export function nameDemoAfter(displayName: string | null | undefined) {
  const firstName = firstNameOf(displayName)
  const now = load()
  const before = now.firstName as string | null
  if (firstName === before) return
  const path = ['competitions', DEMO_ID, 'name']
  const untouched = at(path.join('/')) === contents.demoName(before)
  change({ ...((untouched ? put(now, path, contents.demoName(firstName)) : now) as Tree), firstName })
  keep()
}
