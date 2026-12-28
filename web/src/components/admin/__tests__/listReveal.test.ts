import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, type App } from 'vue'
import { importLanded, useImportReveal } from '../listReveal'

// The reveal after an import is presentation only, and only after an import
// that added dancers: whatever happens, the list is left as it would be.

let reduce = false
let app: App
const cancel = vi.fn()

async function open() {
  document.body.innerHTML = '<div id="app"></div>'
  app = createApp(
    defineComponent({
      setup() {
        useImportReveal(() => document.getElementById('page'))
        return () => h('div', { id: 'page' }, h('section', h('ul', { class: 'sort-target' }, [h('li'), h('li')])))
      },
    }),
  )
  app.mount('#app')
  // (Past the wait for the page to land, and the frame after it.)
  for (let i = 0; i < 4; i++) await nextTick()
  await vi.advanceTimersByTimeAsync(100)
  return () => document.querySelector('[aria-hidden]')
}

beforeEach(() => {
  reduce = false
  cancel.mockClear()
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: reduce }))
  HTMLElement.prototype.animate = vi.fn(() => ({ cancel }) as unknown as Animation)
  // (jsdom lays nothing out: every row counts as in view.)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 50))
})
afterEach(() => {
  app.unmount()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the reveal after an import', () => {
  it('never plays on just opening the page', async () => {
    const layer = await open()
    expect(layer()).toBeNull()
    expect(HTMLElement.prototype.animate).not.toHaveBeenCalled()
  })

  it('plays once after an import that added dancers, then leaves nothing behind', async () => {
    importLanded()
    const layer = await open()
    expect(layer()).not.toBeNull()
    vi.runAllTimers()
    expect(layer()).toBeNull()
    expect(cancel).toHaveBeenCalledTimes(vi.mocked(HTMLElement.prototype.animate).mock.calls.length)
    // Opened again, it's an ordinary visit.
    app.unmount()
    vi.mocked(HTMLElement.prototype.animate).mockClear()
    await open()
    expect(HTMLElement.prototype.animate).not.toHaveBeenCalled()
  })

  it('is skipped by a tap', async () => {
    importLanded()
    const layer = await open()
    window.dispatchEvent(new Event('pointerdown'))
    expect(layer()).toBeNull()
  })

  it('does nothing with Reduce Motion', async () => {
    reduce = true
    importLanded()
    const layer = await open()
    expect(layer()).toBeNull()
    expect(HTMLElement.prototype.animate).not.toHaveBeenCalled()
  })
})
