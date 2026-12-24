import { whenLanded } from '@/lib/pageTransition'

// After a page change, focus goes to the new page's heading, as it does when
// a browser loads a page: a screen reader says where you are, and Tab carries
// on from there. Otherwise it's left on nothing, and the change is silent.
// Going back returns it to the link you'd opened, so you keep your place in a
// list.

const FIELD = 'input, textarea, select, [contenteditable="true"]'
/** How long a page may take to load its heading. */
const PATIENCE_MS = 3000

let keyboard = false
let tapped: Element | null = null
/** Counts taps and key presses, to tell when someone's moved on. */
let inputs = 0
const listen = <K extends 'keydown' | 'pointerdown' | 'click'>(type: K, fn: (e: WindowEventMap[K]) => void) =>
  addEventListener(type, (e) => (inputs++, fn(e)), { capture: true, passive: true })
listen('keydown', () => (keyboard = true))
listen('pointerdown', () => (keyboard = false))
// (Safari doesn't focus a link that's tapped, so go by the tap.)
listen('click', (e) => (tapped = e.target instanceof Element ? e.target.closest('main a, main button') : null))

/** What was opened from each page, by its address. Weak: a page that's gone takes its links with it. */
const opened = new Map<string, WeakRef<HTMLElement>>()

/** The page at `path` is being left. */
export function leavingPage(path: string) {
  if (tapped instanceof HTMLElement) opened.set(path, new WeakRef(tapped))
  else opened.delete(path)
  tapped = null
}

// (Not checkVisibility(): iOS 17.0 to 17.3 don't have it.)
const isShown = (el: HTMLElement) => el.getClientRects().length > 0
const firstShown = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].find(isShown)

function place(el: HTMLElement, ring: boolean) {
  const added = !el.matches('a, button, [tabindex]')
  if (added) el.tabIndex = -1
  // No ring where nobody's using a keyboard, nor on a heading (style.css).
  if (!ring) el.dataset.placed = ''
  el.addEventListener(
    'blur',
    () => {
      delete el.dataset.placed
      if (added) el.removeAttribute('tabindex')
    },
    { once: true },
  )
  el.focus({ preventScroll: true })
}

let latest = 0
/** A page has changed to `path`: put focus where it starts, or, going `back`, where it was. */
export async function focusPage(path: string, { hash = '', back = false } = {}) {
  const turn = ++latest
  const before = document.activeElement
  const since = inputs
  await whenLanded()
  // Drawn first (two frames: the first is still being laid out). Swiped back
  // to, a page lands at once, and Safari takes a skipped-when-off-screen group
  // (content-visibility) that has focus before it's drawn to be off screen: the
  // next tap moved focus, and the group vanished from under it.
  for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame)
  const start = Date.now()
  // (Once they've tapped or typed again, it's too late: taking focus could close the menu they opened.)
  while (turn === latest && inputs === since && Date.now() - start < PATIENCE_MS) {
    const now = document.activeElement
    // Typing, or the page has put focus somewhere itself: leave it.
    if (now?.matches(FIELD) || (now !== before && now?.closest('main'))) return
    // (Behind a sheet that's still closing, nothing can take focus.)
    if (!document.querySelector('dialog:modal')) {
      const link = back ? opened.get(path)?.deref() : null
      if (link?.isConnected && isShown(link)) return place(link, keyboard)
      const waited = Date.now() - start > 500 && !firstShown('main [aria-busy=true]')
      const spot = hash ? document.getElementById(decodeURIComponent(hash.slice(1))) : null
      const heading = spot?.querySelector<HTMLElement>('h2, h3, button') ?? spot ?? firstShown('main h1') ?? (waited ? firstShown('main h2') : null)
      if (heading) return place(heading, false)
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}
