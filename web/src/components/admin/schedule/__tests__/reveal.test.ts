import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope } from 'vue'
import { useFillReveal } from '../reveal'

// The reveal after Autofill is presentation only: whatever happens, the page
// is left as it would be without it.

let reduce = false
let scope: EffectScope
const cancel = vi.fn()

function setup(wide = false) {
  document.body.innerHTML = `<div id="scroll"><div id="empty"><div></div><p>Nothing yet</p></div><div id="grid"><div></div></div></div>`
  const scroll = document.getElementById('scroll')!
  const filled = ref(false)
  scope = effectScope()
  const reveal = scope.run(() =>
    useFillReveal(ref(scroll), ref(document.getElementById('grid')), () => filled.value, ref(wide)),
  )!
  /** What Autofill does: the empty state is swapped for the grid. */
  const fill = async () => {
    document.getElementById('empty')?.remove()
    filled.value = true
    await nextTick()
  }
  return { scroll, reveal, fill, layer: () => scroll.querySelector('[aria-hidden]') }
}

beforeEach(() => {
  reduce = false
  cancel.mockClear()
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: reduce }))
  HTMLElement.prototype.animate = vi.fn(() => ({ cancel }) as unknown as Animation)
})
afterEach(() => {
  scope.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the reveal after Autofill', () => {
  it.each([false, true])('plays over the grid, then leaves nothing behind (wide: %s)', async (wide) => {
    const t = setup(wide)
    t.reveal.arm()
    await t.fill()
    expect(t.layer()).not.toBeNull()
    expect(HTMLElement.prototype.animate).toHaveBeenCalled()
    vi.runAllTimers()
    expect(t.layer()).toBeNull()
    expect(cancel).toHaveBeenCalledTimes(vi.mocked(HTMLElement.prototype.animate).mock.calls.length)
  })

  it.each(['pointerdown', 'keydown', 'wheel', 'scroll'])('skips to the end on %s', async (type) => {
    const t = setup()
    t.reveal.arm()
    await t.fill()
    window.dispatchEvent(new Event(type))
    expect(t.layer()).toBeNull()
    expect(cancel).toHaveBeenCalled()
  })

  it('does nothing with Reduce Motion', async () => {
    reduce = true
    const t = setup()
    t.reveal.arm()
    await t.fill()
    expect(t.layer()).toBeNull()
    expect(HTMLElement.prototype.animate).not.toHaveBeenCalled()
  })

  it('only plays for the fill it was armed for', async () => {
    const t = setup()
    t.reveal.arm()
    t.reveal.disarm()
    await t.fill()
    expect(t.layer()).toBeNull()
  })

  it('leaves the schedule as usual if it fails', async () => {
    vi.mocked(HTMLElement.prototype.animate).mockImplementation(() => {
      throw new Error('no')
    })
    const t = setup()
    t.reveal.arm()
    await t.fill()
    expect(t.layer()).toBeNull()
  })
})
