// The art for one device: every shot side by side on one long strip.
// render.ts cuts the strip into the store's slots.
//
// One field runs behind the whole strip: the dancer colours (style.css), deep,
// each at the middle of its slot, with soft blobs over the joins so they spill
// into each other. Side by side in a store, the set reads as one painting and
// not seven rectangles. Type, phone and Scott go white on it. A shot's decor (Scott, the app's props) draws behind or in
// front of its phone.
import type { Device } from './devices.ts'
import { phone, phoneBox } from './frame.ts'
import { box, draw, leap } from './mark.ts'
import type { Shot } from './shots.ts'

const FONT = new URL(
  '../node_modules/@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2',
  import.meta.url,
).href

// The dancer colours (style.css), deep (light mode) and luminous (dark mode).
const DEEP = {
  blue: '#0065bd',
  teal: '#00707a',
  pink: '#b0266e',
  orange: '#b04a00',
  purple: '#6a3fa0',
  green: '#1d6a48',
}
const GLOW = {
  blue: '#62aaf0',
  teal: '#3fc2c9',
  pink: '#ec6fae',
  orange: '#f28a3c',
  purple: '#9b75d6',
  green: '#3fa676',
}
type Hue = keyof typeof DEEP

/** Each slot's colour, in order: neighbours on the colour wheel, so they mix cleanly. */
const HUES: Hue[] = ['blue', 'purple', 'pink', 'orange', 'green', 'teal', 'blue']

/** What goes on the field. */
export interface Paint {
  ink: string
  muted: string
  /** Shadows, as "r,g,b", tinted to the field. */
  shade: string
}

const hex = (h: string, a: number) =>
  h +
  Math.round(Math.max(0, Math.min(1, a)) * 255)
    .toString(16)
    .padStart(2, '0')

const PAINT: Paint = { ink: '#ffffff', muted: 'rgba(255,255,255,.86)', shade: '10,16,30' }

/** The field behind `n` slots, as CSS backgrounds (top layer first). */
function field(n: number, W: number, H: number): string {
  // Tilted, so no colour ends on an upright line, and eased, so none ends on a
  // line at all: each slot's colour is flat at its middle and blends between.
  const tilt = (12 * Math.PI) / 180
  const len = n * W * Math.cos(tilt) + H * Math.sin(tilt)
  const at = (x: number) => ((x - (n * W) / 2) * Math.cos(tilt) + len / 2) / len
  const stops: string[] = []
  for (let i = 0; i < n; i++) {
    stops.push(`${DEEP[HUES[i]]} ${(at((i + 0.5) * W) * 100).toFixed(3)}%`)
    if (i < n - 1)
      for (let k = 1; k < 10; k++) {
        const t = k / 10
        const e = t + (t * t * (3 - 2 * t) - t) * 0.7
        stops.push(
          `color-mix(in oklch, ${DEEP[HUES[i + 1]]} ${(e * 100).toFixed(1)}%, ${DEEP[HUES[i]]}) ${(at((i + 0.5 + t) * W) * 100).toFixed(3)}%`,
        )
      }
  }
  const base = `linear-gradient(102deg in oklab, ${stops.join(', ')})`
  // Soft blobs, uneven in size and height, most of them over a join, so a
  // colour spills into the slot beside it: [x in slots, y, width, height, colour, strength].
  const blobs: [number, number, number, number, string, number][] = [
    [0.12, 0.1, 0.7, 0.26, '#3fc2c9', 0.45],
    [0.95, 0.4, 0.8, 0.3, GLOW.blue, 0.6],
    [1.1, 0.93, 0.95, 0.3, DEEP.pink, 0.75],
    [1.72, 0.03, 0.75, 0.18, GLOW.pink, 0.45],
    [2.05, 0.55, 0.65, 0.34, GLOW.purple, 0.6],
    [2.75, 0.92, 0.9, 0.28, DEEP.purple, 0.75],
    [2.95, 0.2, 0.7, 0.22, GLOW.orange, 0.38],
    [3.45, 0.5, 0.75, 0.3, GLOW.pink, 0.5],
    [3.98, 0.86, 0.85, 0.34, DEEP.orange, 0.85],
    [3.98, 0.04, 0.5, 0.2, '#e0962a', 0.45],
    [4.5, 0.13, 0.72, 0.24, DEEP.green, 0.95],
    [4.62, 0.45, 0.7, 0.28, GLOW.green, 0.5],
    [5.05, 0.2, 0.75, 0.2, GLOW.teal, 0.4],
    [5.2, 0.9, 0.95, 0.3, DEEP.blue, 0.75],
    [6.0, 0.42, 0.8, 0.32, GLOW.teal, 0.55],
    [6.35, 0.95, 0.8, 0.26, DEEP.purple, 0.7],
    [6.85, 0.12, 0.6, 0.26, GLOW.blue, 0.5],
  ]
  // Eased to nothing, so no blob has a rim.
  const fade = (c: string, a: number) =>
    [1, 0.93, 0.76, 0.52, 0.28, 0.1, 0].map((k, q) => `${hex(c, a * k)} ${((q / 6) * 100).toFixed(1)}%`).join(', ')
  return [
    `linear-gradient(180deg, rgba(0,0,0,0) 40%, rgba(0,0,0,.16) 100%)`,
    ...blobs.map(([x, y, w, h, c, a]) => `radial-gradient(${w * W}px ${h * H}px at ${x * W}px ${y * H}px, ${fade(c, a)})`),
    base,
  ].join(',')
}

export interface Raw {
  png: string
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** What a shot's decor draws with: its slot, the phone's box in the slot's own pixels, and its paint. */
export interface Ctx {
  W: number
  H: number
  /** The phone's outer edge, as laid out (before any turn). */
  r: Rect
  /** Scott's measure: a phone screen's width, or as much of a tablet's, so he's the same size on any device. */
  u: number
  device: Device
  paint: Paint
  /** Where the words end, in the slot's pixels. */
  words: number
}

export interface Decor {
  layer: 'back' | 'front'
  draw: (c: Ctx) => string
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')

/** The brand lockup's height (the mark and "ScotDance.app"), and the gap under it. */
const lockup = (device: Device) => device.art.title * 0.86

/** The sign-off's logo: its height, and the gap under it. */
const signMark = (device: Device) => device.art.title * 2.1
const signGap = (device: Device) => device.art.title * 0.42

/** Where the words end: the top margin, the lockup or sign-off logo if any, the title (one line on a sign-off, else two), a gap, one line of subtitle. */
export const wordsEnd = (device: Device, shot?: Shot) => {
  const { art } = device
  if (shot?.signoff) return art.top + signMark(device) + signGap(device) + art.title + art.sub * 1.95
  return (
    art.top + (shot?.brand ? lockup(device) : 0) + art.title * 1.0 * 2 + art.sub * 1.95
  )
}

/** Where a shot's phone sits, in its slot's own pixels. */
function place(device: Device, shot: Shot): Rect {
  const { slot, art } = device
  const p = shot.phone ?? {}
  const w = art.screen * (p.scale ?? 1)
  const h = phoneBox(w, device).h
  const y = wordsEnd(device, shot) + art.title * 0.42 + (p.dy ?? 0) * slot.height
  return { x: (slot.width - w) / 2 + (p.dx ?? 0) * slot.width, y, w, h }
}

/** The app's lockup (the sidebar's): Scott as the logo, and "ScotDance.app", in white. */
function brand(device: Device) {
  const mark = device.art.title * 0.5
  const j = leap(0)
  const b = box(j)
  const k = mark / Math.max(b.w, b.h)
  const svg =
    `<svg width="${(b.w * k).toFixed(0)}" height="${(b.h * k).toFixed(0)}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}">` +
    `${draw(j, { ink: '#ffffff' })}</svg>`
  return `<div class="brand" style="height:${mark}px;margin-bottom:${(lockup(device) - mark).toFixed(0)}px;gap:${(mark * 0.32).toFixed(0)}px;font-size:${(mark * 0.62).toFixed(0)}px">${svg}<span>ScotDance.app</span></div>`
}

/** The sign-off's logo: Scott as the logo, white, big, over the app's name. */
function signoff(device: Device) {
  const h = signMark(device)
  const j = leap(0)
  const b = box(j)
  return (
    `<div style="height:${h.toFixed(0)}px;margin-bottom:${signGap(device).toFixed(0)}px">` +
    `<svg width="${((b.w / b.h) * h).toFixed(0)}" height="${h.toFixed(0)}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}">${draw(j, { ink: '#ffffff' })}</svg></div>`
  )
}

const GRAIN =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='320' height='320'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .6 0'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")"

export function compose(device: Device, shots: Shot[], raws: Record<string, Raw>) {
  const { width: W, height: H } = device.slot
  const { art } = device
  const parts: string[] = []
  shots.forEach((shot, i) => {
    const raw = raws[shot.scene]
    if (!raw) throw new Error(`No capture for "${shot.scene}" on ${device.id}`)
    const pt = PAINT
    const r = place(device, shot)
    const left = i * W
    const ctx: Ctx = {
      W,
      H,
      r,
      u: Math.min(r.w, ((r.w * device.viewport.height) / device.viewport.width) * 0.46),
      device,
      paint: pt,
      words: wordsEnd(device, shot),
    }
    const layer = (which: Decor['layer'], z: number) => {
      const svg = (shot.decor ?? [])
        .filter((d) => d.layer === which)
        .map((d) => d.draw(ctx))
        .join('')
      return svg
        ? `<svg class="layer ${which}" style="z-index:${z};--shade:${pt.shade}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${svg}</svg>`
        : ''
    }
    // The field runs on behind; a slot's phone and props stay inside it.
    parts.push(
      `<section class="slot" style="left:${left}px;">` +
        `<header style="left:${art.side}px;top:${art.top}px;width:${W - art.side * 2}px;color:${pt.ink}">` +
        (shot.brand ? brand(device) : '') +
        (shot.signoff ? signoff(device) : '') +
        `<h1>${esc(shot.title)
          .split('\n')
          .map((l) => `<span class="ln">${l}</span>`)
          .join('<br>')}</h1>` +
        (shot.sub
          ? `<p style="font-size:${art.sub}px;color:${pt.muted}">${esc(shot.sub)}</p>`
          : '') +
        `</header>` +
        layer('back', 1) +
        phone({
          x: r.x,
          y: r.y,
          w: r.w,
          img: raw.png,
          device,
          finish: 'white',
          tilt: shot.phone?.tilt,
          lift: 1.5,
          shade: pt.shade,
        }) +
        layer('front', 4) +
        `<div class="grain"></div>` +
        `</section>`,
    )
  })
  // Headlines: one size for the whole set, as big as the longest line allows, at most art.title.
  const fit = `<script>
document.fonts.ready.then(() => {
  const lines = [...document.querySelectorAll('h1 .ln')]
  const room = ${W - art.side * 2}
  const probe = 100
  document.querySelectorAll('h1').forEach((h) => (h.style.fontSize = probe + 'px'))
  const widest = Math.max(...lines.map((l) => l.getBoundingClientRect().width))
  const size = Math.min(${art.title}, Math.floor((probe * room) / widest))
  document.querySelectorAll('h1').forEach((h) => (h.style.fontSize = size + 'px'))
  document.body.dataset.ready = '1'
})
</script>`
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:Atkinson;src:url('${FONT}') format('woff2');font-weight:200 800}
*{box-sizing:border-box}
html,body{margin:0}
#strip{position:relative;width:${W * shots.length}px;height:${H}px;overflow:hidden}
.slot{position:absolute;top:0;width:${W}px;height:${H}px;overflow:hidden}
.grain{position:absolute;inset:0;background-image:${GRAIN};background-size:320px;z-index:7;pointer-events:none;opacity:.07;mix-blend-mode:overlay}
.brand{display:flex;align-items:center;justify-content:center;font-weight:650;letter-spacing:-0.01em}
header{position:absolute;z-index:6;font-family:Atkinson,system-ui;text-align:center}
h1{margin:0;font-weight:800;letter-spacing:-0.04em;line-height:1;font-size:${art.title}px}
.ln{white-space:nowrap}
p{margin:${art.sub * 0.55}px 0 0;font-weight:500;letter-spacing:-0.01em;line-height:1.25}
.layer{position:absolute;left:0;top:0;overflow:hidden}
.layer.front{filter:drop-shadow(0 ${(H * 0.008).toFixed(0)}px ${(H * 0.012).toFixed(0)}px rgba(var(--shade),.28))}
</style></head><body><div id="strip" style="background:${field(shots.length, W, H)}">${parts.join('')}</div>${fit}</body></html>`
}

export const loadRaw = (dir: string, scene: string): Raw => ({
  png: `${dir}${scene}.png`,
})
