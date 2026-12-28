import { watch, type Ref } from 'vue'
import { arrive, reduced, sweepBand, useReveal, type Piece, type Stage } from '@/lib/reveal'

// Autofill on an empty day: the filled schedule is shown arriving, once. On a
// phone a tilted band of colour sweeps down it and each line settles in as
// the band passes; from `md` the page is ruled out, then the chips are dealt
// from the sidebar, a section at a time.
//
// Presentation only (lib/reveal.ts): the schedule is already saved and
// rendered underneath. What is below the fold is simply there.

const STD = 'cubic-bezier(0.2, 0, 0, 1)'

interface Line extends Piece {
  type: 'hdr' | 'evt' | 'row' | 'other'
}

/** The grid's lines, top to bottom: headers, notes, rows and buttons. */
function lines(grid: HTMLElement): Line[] {
  const out: Line[] = []
  const add = (el: Element | undefined, type: Line['type']) => {
    if (el instanceof HTMLElement) out.push({ el, type, r: el.getBoundingClientRect() })
  }
  for (const top of Array.from(grid.children)) {
    if (!top.matches('[data-block]')) {
      add(top, out.length ? 'other' : 'hdr')
      continue
    }
    for (const part of Array.from(top.firstElementChild?.children ?? [])) {
      if (!part.matches('[data-event]')) {
        add(part, 'other')
        continue
      }
      const [head, note, rows] = Array.from(part.children)
      add(head, 'evt')
      add(note, 'other')
      for (const row of Array.from(rows?.children ?? [])) add(row, row.matches('[data-row]') ? 'row' : 'other')
    }
  }
  return out
}

// ---------- Phones: an angled band ----------

function sweep(stage: Stage, empty: HTMLElement, units: Line[], chips: Piece[]) {
  const when = sweepBand(stage)
  // The empty state goes just before the leading edge reaches each part of it.
  for (const el of Array.from(empty.querySelectorAll(':scope > div:first-child, .text-title, p, button'))) {
    const r = el.getBoundingClientRect()
    stage.tl(el, [{ opacity: 1 }, { opacity: 0 }], when(r.left + r.width / 2, r.top, -26), 60)
  }
  // Each line drops into place as the band's core crosses it, its chips just after.
  for (const u of units) arrive(stage, when, u)
  for (const c of chips) arrive(stage, when, c, 30)
}

// ---------- From `md`: ruled out, then dealt from the sidebar ----------

const FLIGHT = 470
const BEAT = 150
const KINDS = ['dance', 'group', 'judge']

/** A gentle arc from a to b, as offsets from b, eased out along its length. */
function arc(a: { x: number; y: number }, b: { x: number; y: number }, bulge: number, max: number, n = 14) {
  const vx = b.x - a.x
  const vy = b.y - a.y
  const len = Math.hypot(vx, vy) || 1
  const k = Math.min(len * bulge, max)
  const mx = (a.x + b.x) / 2 + (vy / len) * k
  const my = (a.y + b.y) / 2 - (vx / len) * k
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n
    const p = 1 - Math.pow(1 - Math.pow(t, 1.25), 3)
    const q = 1 - p
    return { t, x: q * q * a.x + 2 * q * p * mx + p * p * b.x - b.x, y: q * q * a.y + 2 * q * p * my + p * p * b.y - b.y }
  })
}

function deal({ box, layer, tl }: Stage, empty: HTMLElement, units: Line[], chips: Piece[], grid: HTMLElement) {
  tl(empty, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.985)' }], 20, 150, 'ease-out')

  // The page first: each bar and row's line is drawn out from the left.
  const fade = (el: Element, at: number, dur: number) => tl(el, [{ opacity: 0 }, { opacity: 1 }], at, dur)
  // (Scaled about its left edge without touching transform-origin.)
  const rule = ({ el, r }: Piece, at: number, dur: number) => {
    tl(el, [{ transform: `translateX(${-r.width / 2}px) scaleX(0)` }, { transform: 'translateX(0) scaleX(1)' }], at, dur, STD)
    fade(el, at, 1)
  }
  units.forEach((u, i) => {
    const at = 20 + i * 22
    if (u.type === 'hdr')
      tl(u.el, [{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'translateY(0)' }], 0, 220, STD)
    else if (u.type === 'evt') {
      rule(u, at, 260)
      // (Not the grip: with a mouse it only shows on hover.)
      for (const inner of Array.from(u.el.children)) if (!inner.matches('[data-grip]')) fade(inner, at + 230, 160)
    } else if (u.type === 'row') {
      rule(u, at, 240)
      for (const late of Array.from(u.el.querySelectorAll(':scope > div > button'))) fade(late, at + 420, 200)
    } else tl(u.el, [{ opacity: 0, transform: 'translateX(-8px)' }, { opacity: 1, transform: 'translateX(0)' }], at + 60, 240, STD)
  })

  // Then the chips, a hand at a time: each session's dances, age groups, judges.
  const elastic = getComputedStyle(document.documentElement).getPropertyValue('--ease-elastic').trim() || 'ease-out'
  const sources = Array.from(document.querySelectorAll<HTMLElement>('aside [data-chip]')).filter((el) => !grid.contains(el))
  const side = sources[0]?.closest('aside')?.getBoundingClientRect()
  const blocks = Array.from(grid.querySelectorAll('[data-block]'))
  const cards = chips.map((c) => ({ ...c, kind: c.el.dataset.chip, block: blocks.indexOf(c.el.closest('[data-block]')!) }))
  const hands = [...new Set(cards.map((c) => c.block))]
    .sort((x, y) => x - y)
    .flatMap((b) => KINDS.map((kind) => cards.filter((c) => c.block === b && c.kind === kind)))
    .filter((hand) => hand.length)
  // Uneven, but the same every time.
  const wobble = (i: number, seed: number) => Math.sin(i * 2.399 + seed * 1.7) * 0.5 + Math.sin(i * 0.731 + seed) * 0.5
  // About 1.2 s of dealing whatever is in view, so a taller window isn't slower.
  const gap = Math.max(26, Math.min(64, (1150 - BEAT * (hands.length - 1)) / Math.max(1, cards.length)))
  let at = 20 + Math.max(0, units.findIndex((u) => u.type === 'row')) * 22 + 150
  let n = 0
  const firstOut = new Map<HTMLElement, number>()
  const lastIn = new Map<HTMLElement, number>()
  hands.forEach((hand, h) => {
    if (h) at += BEAT
    for (const c of hand) {
      const w = wobble(n, h)
      // A chip and its sidebar entry share a kind and a full name.
      const src = sources.find((s) => s.dataset.chip === c.kind && s.title === c.el.title)
      if (src && side) {
        const s = src.getBoundingClientRect()
        // (An entry scrolled out of the sidebar's view leaves from the edge it's past.)
        const from = { x: s.left, y: Math.max(side.top + 8, Math.min(s.top, side.bottom - 44)) }
        const g = c.el.cloneNode(true) as HTMLElement
        Object.assign(g.style, { position: 'absolute', margin: '0', left: `${c.r.left - box.left}px`, top: `${c.r.top - box.top}px`, width: `${c.r.width}px`, height: `${c.r.height}px`, transformOrigin: '0 0', willChange: 'transform, opacity' })
        layer.append(g)
        const s0 = Math.min(1, s.width / c.r.width)
        const tilt = (n % 2 ? 1 : -1) * (1.4 + 0.9 * Math.abs(w))
        const pts = arc(from, { x: c.r.left, y: c.r.top }, 0.2 + 0.07 * w, 100)
        const far = Math.hypot(pts[0].x, pts[0].y) || 1
        const frames: Keyframe[] = pts.map((p) => {
          const k = Math.max(0, Math.min(1, 1 - Math.hypot(p.x, p.y) / far))
          return {
            offset: p.t * 0.995,
            transform: `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) rotate(${(tilt * Math.sin(Math.PI * Math.min(1, k * 1.15))).toFixed(2)}deg) scale(${(s0 + (1 - s0) * k).toFixed(3)})`,
            opacity: Math.min(1, p.t * 9),
          }
        })
        frames.push({ offset: 1, transform: 'translate(0, 0) rotate(0deg) scale(1)', opacity: 0 })
        tl(g, frames, at, FLIGHT)
        // The real chip takes over as its copy lands, with a dropped chip's settle.
        fade(c.el, at + FLIGHT - 1, 1)
        tl(c.el, [{ transform: 'scale(0.955)' }, { transform: 'scale(1)' }], at + FLIGHT, 260, elastic)
        if (!firstOut.has(src)) firstOut.set(src, at)
        lastIn.set(src, at)
      } else
        // Nothing to fly from: it pops in where it is.
        tl(
          c.el,
          [
            { transform: 'scale(0.8)', opacity: 0, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
            { transform: 'scale(1.045)', opacity: 1, offset: 0.55, easing: 'ease-in-out' },
            { transform: 'scale(1)', opacity: 1 },
          ],
          at + FLIGHT - 150,
          300,
        )
      at += gap * (1 + 0.38 * w)
      n++
    }
  })
  // A sidebar entry dims while its copies are on their way.
  for (const [src, t0] of firstOut) {
    const dur = lastIn.get(src)! + FLIGHT * 0.7 - t0
    tl(
      src,
      [
        { opacity: 1, transform: 'scale(1)' },
        { opacity: 0.5, transform: 'scale(0.97)', offset: Math.min(0.4, 90 / dur) },
        { opacity: 0.5, transform: 'scale(1)', offset: Math.max(0.6, 1 - 160 / dur) },
        { opacity: 1, transform: 'scale(1)' },
      ],
      t0,
      dur,
    )
  }
}

/**
 * `arm()` just before a fill that may turn an empty day into a schedule (and
 * `disarm()` if it changed nothing): the reveal plays as the grid first shows.
 */
export function useFillReveal(
  scrollEl: Ref<HTMLElement | null>,
  gridEl: Ref<HTMLElement | null>,
  filled: () => boolean,
  wide: Ref<boolean>,
) {
  /** The empty state as it was, to leave in step with the arrival. */
  let ghost: Piece | null = null
  const { play, stop } = useReveal()

  function arm() {
    const el = scrollEl.value?.firstElementChild
    // Reduce Motion: the day is simply there.
    if (!(el instanceof HTMLElement) || el === gridEl.value || filled() || reduced() || !el.animate) return
    ghost = { el: el.cloneNode(true) as HTMLElement, r: el.getBoundingClientRect() }
  }
  function disarm() {
    ghost = null
  }

  function reveal(scroll: HTMLElement, grid: HTMLElement, empty: Piece) {
    const view = scroll.getBoundingClientRect()
    // Clipped to the schedule (with its sidebar, where chips fly from it).
    const side = wide.value ? document.querySelector('aside:has([data-chip])')?.getBoundingClientRect() : undefined
    const left = Math.min(view.left, side?.left ?? view.left)
    const top = Math.min(view.top, side?.top ?? view.top)
    const box = new DOMRect(left, top, Math.max(view.right, side?.right ?? 0) - left, Math.max(view.bottom, side?.bottom ?? 0) - top)
    play(scroll, box, (stage) => {
      Object.assign(empty.el.style, { position: 'absolute', margin: '0', left: `${empty.r.left - box.left}px`, top: `${empty.r.top - box.top}px`, width: `${empty.r.width}px`, animation: 'none' })
      stage.layer.append(empty.el)
      const seen = <T extends Piece>(p: T) => p.r.height > 0 && p.r.top < view.bottom
      const units = lines(grid).filter(seen)
      const chips = Array.from(grid.querySelectorAll<HTMLElement>('[data-chip]'))
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(seen)
      if (wide.value) deal(stage, empty.el, units, chips, grid)
      else sweep(stage, empty.el, units, chips)
    })
  }

  watch(
    filled,
    (now) => {
      const empty = ghost
      ghost = null
      if (!now || !empty || !scrollEl.value || !gridEl.value) return stop()
      reveal(scrollEl.value, gridEl.value, empty)
    },
    // (Once the grid is on the page, before it is painted.)
    { flush: 'post' },
  )

  return { arm, disarm }
}
