import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope } from 'vue'
import { useBandReveal } from '../reveal'

// The band over something that has just arrived (an entry list's preview) is
// presentation only: whatever happens, the page is left as it would be.

let reduce = false
let scope: EffectScope
const cancel = vi.fn()

function setup(open = false) {
  document.body.innerHTML = '<main><div id="page"><p data-reveal></p><ul><li data-reveal></li><li data-reveal></li></ul></div></main>'
  const page = document.getElementById('page')!
  const shown = ref(open)
  scope = effectScope()
  scope.run(() => useBandReveal(() => page, () => shown.value))
  const show = async (now = true) => {
    shown.value = now
    await nextTick()
  }
  return { show, layer: () => page.querySelector('[aria-hidden]') }
}

beforeEach(() => {
  reduce = false
  cancel.mockClear()
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: reduce }))
  HTMLElement.prototype.animate = vi.fn(() => ({ cancel }) as unknown as Animation)
  // (jsdom lays nothing out: every piece counts as in view.)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 50))
})
afterEach(() => {
  scope.stop()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the band over what has just arrived', () => {
  it('never plays on a page that opens with it there', async () => {
    const t = setup(true)
    await nextTick()
    expect(t.layer()).toBeNull()
    expect(HTMLElement.prototype.animate).not.toHaveBeenCalled()
  })

  it('plays as it arrives, then leaves nothing behind; and again the next time', async () => {
    const t = setup()
    await t.show()
    expect(t.layer()).not.toBeNull()
    // The band, and each of the three pieces.
    expect(HTMLElement.prototype.animate).toHaveBeenCalledTimes(4)
    vi.runAllTimers()
    expect(t.layer()).toBeNull()
    expect(cancel).toHaveBeenCalledTimes(4)
    await t.show(false)
    await t.show()
    expect(t.layer()).not.toBeNull()
  })

  it.each(['pointerdown', 'keydown', 'wheel', 'scroll'])('is skipped by %s', async (type) => {
    const t = setup()
    await t.show()
    window.dispatchEvent(new Event(type))
    expect(t.layer()).toBeNull()
    expect(cancel).toHaveBeenCalled()
  })

  it('is cleared away if what it shows goes mid-way', async () => {
    const t = setup()
    await t.show()
    await t.show(false)
    expect(t.layer()).toBeNull()
  })

  it('does nothing with Reduce Motion', async () => {
    reduce = true
    const t = setup()
    await t.show()
    expect(t.layer()).toBeNull()
    expect(HTMLElement.prototype.animate).not.toHaveBeenCalled()
  })

  it('leaves the page as usual when animating fails', async () => {
    vi.mocked(HTMLElement.prototype.animate).mockImplementation(() => {
      throw new Error('no')
    })
    const t = setup()
    await t.show()
    expect(t.layer()).toBeNull()
  })
})
