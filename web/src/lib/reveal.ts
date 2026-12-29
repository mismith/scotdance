import { onScopeDispose, watch } from 'vue'

// Something that has just arrived, shown arriving, once: the schedule after
// Autofill (components/admin/schedule/reveal.ts), an entry list read into its
// preview (views/manage/ImportDancers.vue).
//
// Presentation only. What it shows is already saved and rendered underneath,
// and all of it is undone (animations cancelled, the layer removed) when it
// ends, is skipped by a tap, key or scroll, or fails. Only transform and
// opacity ever move: cheap phones hitch on anything else.

const SKIP = ['pointerdown', 'touchstart', 'keydown', 'wheel', 'scroll']

export type Timeline = (el: Element, frames: Keyframe[], at: number, duration: number, easing?: string) => void
export interface Piece {
  el: HTMLElement
  r: DOMRect
}
export interface Stage {
  /** The layer's box, in the viewport. */
  box: DOMRect
  layer: HTMLElement
  tl: Timeline
}

export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** One reveal at a time: `play` builds it on a layer over `box`, `stop` clears it away. */
export function useReveal() {
  let anims: Animation[] = []
  let layer: HTMLElement | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  function stop() {
    clearTimeout(timer)
    for (const type of SKIP) removeEventListener(type, stop, true)
    for (const a of anims) a.cancel()
    anims = []
    layer?.remove()
    layer = null
  }

  /** `host` holds the layer (inert, clipped to `box`, under the app's bars: they sit at z-30). */
  function play(host: HTMLElement, box: DOMRect, build: (stage: Stage) => void) {
    stop()
    // Reduce Motion: it is simply there.
    if (reduced() || !host.animate) return
    try {
      layer = document.createElement('div')
      layer.inert = true
      layer.setAttribute('aria-hidden', 'true')
      Object.assign(layer.style, { position: 'fixed', left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, overflow: 'hidden', pointerEvents: 'none', zIndex: '25' })
      // First, not last: the host's own spacing (space-y) would give what was last
      // a margin, and taking it away again moves the page under a tap.
      host.prepend(layer)
      // (Under a transformed page, fixed is measured from that page.)
      const off = layer.getBoundingClientRect()
      layer.style.left = `${2 * box.left - off.left}px`
      layer.style.top = `${2 * box.top - off.top}px`
      let end = 0
      build({
        box,
        layer,
        tl: (el, frames, at, duration, easing = 'linear') => {
          anims.push(el.animate(frames, { delay: at, duration, easing, fill: 'both' }))
          end = Math.max(end, at + duration)
        },
      })
      timer = setTimeout(stop, end + 50)
      for (const type of SKIP) addEventListener(type, stop, { capture: true, passive: true })
    } catch {
      // However it fails, the page is there as usual.
      stop()
    }
  }

  onScopeDispose(stop)
  return { play, stop }
}

// ---------- An angled band of colour, top to bottom ----------

const TILT = 12
// Strength up the band from its leading (lower) edge: a crisp rise, a short
// core, a long soft tail.
const LEAD = 24
const CORE = 26
const TAIL = 200
const PEAK = 0.88
// Left to right across the box (the band is 140% of its width).
const BLEND: [number, string][] = [[0.143, '#2fc4cc'], [0.2, '#35acde'], [0.257, '#3d8ff0'], [0.39, '#6b7bf5'], [0.529, '#8b5cf6'], [0.69, '#c153cb'], [0.857, '#ec4899']]
const START = 40
const SWEEP = 900
/** Even speed, easing out over the last 40%. */
const glide = (x: number) => (x < 0.6 ? 1.25 * x : 0.75 + 1.25 * (x - 0.6) - 1.5625 * (x - 0.6) ** 2)

/**
 * Sweeps the band down the stage. Returns when (ms) the band, `up` px behind
 * its leading edge, crosses a point: what it passes over is timed by that.
 */
export function sweepBand({ box, layer, tl }: Stage) {
  const tan = Math.tan((TILT * Math.PI) / 180)
  const cx = box.left + box.width / 2
  // How far the tilt drops the band's leading side, and lifts the other.
  const E = (box.width / 2) * tan
  const H = LEAD + CORE + TAIL
  const strength = (up: number) => {
    if (up < LEAD) return PEAK * (up / LEAD) ** 1.4
    if (up < LEAD + CORE) return PEAK
    return PEAK * (1 - (up - LEAD - CORE) / TAIL) ** 2.2
  }
  // One layer that only translates. The band is painted once, as a picture
  // (colour across, strength up it), so there is no mask to animate and its
  // fixed tilt stays smooth. Wider than the box, so no corner ever shows.
  const mover = document.createElement('div')
  Object.assign(mover.style, { position: 'absolute', left: '-20%', width: '140%', top: `${-H - E}px`, height: `${H}px`, willChange: 'transform' })
  const band = document.createElement('canvas')
  const k = Math.min(2, devicePixelRatio || 1)
  band.width = Math.ceil(box.width * 1.4 * k)
  band.height = Math.ceil(H * k)
  Object.assign(band.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', transform: `rotate(${-TILT}deg)` })
  const ctx = band.getContext('2d')
  if (ctx) {
    const across = ctx.createLinearGradient(0, 0, band.width, 0)
    for (const [at, colour] of BLEND) across.addColorStop(at, colour)
    ctx.fillStyle = across
    ctx.fillRect(0, 0, band.width, band.height)
    const up = ctx.createLinearGradient(0, band.height, 0, 0)
    for (let i = 0; i <= 50; i++) up.addColorStop(i / 50, `rgba(0,0,0,${strength((i / 50) * H).toFixed(3)})`)
    ctx.globalCompositeOperation = 'destination-in'
    ctx.fillStyle = up
    ctx.fillRect(0, 0, band.width, band.height)
  }
  mover.append(band)
  layer.append(mover)
  const span = box.height + H + 2 * E
  const frames: Keyframe[] = []
  for (let i = 0; i <= 24; i++) frames.push({ offset: i / 24, transform: `translateY(${(span * glide(i / 24)).toFixed(1)}px)` })
  tl(mover, frames, START, SWEEP)

  return (x: number, y: number, up: number) => {
    const target = Math.max(0, Math.min(1, (y + (x - cx) * tan - box.top + E + up) / span))
    let lo = 0
    let hi = 1
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2
      if (glide(mid) < target) lo = mid
      else hi = mid
    }
    return START + SWEEP * hi
  }
}

/** A line drops into place as the band's core crosses it (`late` ms after). */
export function arrive({ box, tl }: Stage, when: ReturnType<typeof sweepBand>, { el, r }: Piece, late = 0) {
  tl(
    el,
    [
      { opacity: 0, transform: 'translateY(-12px)', easing: 'cubic-bezier(0.3, 0, 0.2, 1)' },
      { opacity: 1, transform: 'translateY(1.5px)', offset: 0.62, easing: 'ease-in-out' },
      { opacity: 1, transform: 'translateY(0)' },
    ],
    when(r.left, Math.min(r.top + Math.min(r.height, 44) / 2, box.bottom), LEAD + CORE + 22) + late,
    340,
  )
}

/**
 * When `shown` turns true, the band sweeps the page `root` is on (its `main`,
 * so from `md` the whole content area) and the `[data-reveal]` pieces in view
 * settle in behind it. Never on a page that opens with it already shown.
 */
export function useBandReveal(root: () => HTMLElement | null | undefined, shown: () => boolean) {
  const { play, stop } = useReveal()
  watch(
    shown,
    (now) => {
      const el = root()
      if (!now || !el) return stop()
      const r = (el.closest('main') ?? el).getBoundingClientRect()
      const top = Math.max(r.top, 0)
      const box = new DOMRect(r.left, top, r.width, Math.min(r.bottom, innerHeight) - top)
      play(el, box, (stage) => {
        const when = sweepBand(stage)
        for (const piece of Array.from(el.querySelectorAll<HTMLElement>('[data-reveal]'))) {
          const row = { el: piece, r: piece.getBoundingClientRect() }
          if (row.r.height > 0 && row.r.bottom > box.top && row.r.top < box.bottom) arrive(stage, when, row)
        }
      })
    },
    // (Once it is on the page, before it is painted.)
    { flush: 'post' },
  )
}
