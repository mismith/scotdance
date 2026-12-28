import { onActivated, onMounted, onScopeDispose } from 'vue'
import { arrive, reduced, sweepBand, useReveal } from '@/lib/reveal'
import { whenLanded } from '@/lib/pageTransition'

// An import that added dancers: back on the list, the same band of colour as
// Autofill's (lib/reveal.ts) sweeps down the page and the rows settle in as
// it passes. Only then: never on opening the page, an add or an edit.

let landed = false
/** Call once an import that added dancers is saved, before going back to the list. */
export function importLanded() {
  landed = true
}

/** The next frame (or 100 ms, where frames are held back: a hidden tab). */
const frame = () =>
  new Promise<void>((done) => {
    requestAnimationFrame(() => done())
    setTimeout(done, 100)
  })

/** `root`: the list editor's `$el` (the start of a fragment), or any element the list (`.sort-target`) is in. */
export function useImportReveal(root: () => Node | null | undefined) {
  const { play } = useReveal()
  let hold: Animation | undefined
  const release = () => {
    hold?.cancel()
    hold = undefined
  }

  async function run() {
    if (!landed) return
    landed = false
    const el = root()
    const list = (el instanceof Element ? el : el?.parentElement)?.querySelector<HTMLElement>('.sort-target')
    const column = list?.closest('section')
    if (!list || !column || reduced() || !list.animate) return
    // Out of sight while the page slides in, so nothing shows twice.
    hold = list.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: 'both' })
    try {
      await whenLanded()
      // The page's own scroll back to the top is heard a frame later: let it pass, or it would count as a skip.
      await frame()
      if (!hold || !list.isConnected) return
      // The whole page: the list, and from `md` the pane beside it, under one band.
      const page = column.parentElement ?? column
      const r = page.getBoundingClientRect()
      const top = Math.max(r.top, 0)
      const box = new DOMRect(r.left, top, r.width, Math.min(r.bottom, innerHeight) - top)
      play(page, box, (stage) => {
        const when = sweepBand(stage)
        for (const el of Array.from(list.children)) {
          const row = { el: el as HTMLElement, r: el.getBoundingClientRect() }
          if (row.r.height > 0 && row.r.bottom > box.top && row.r.top < box.bottom) arrive(stage, when, row)
        }
      })
    } finally {
      release()
    }
  }

  onMounted(run)
  onActivated(run)
  onScopeDispose(release)
}
