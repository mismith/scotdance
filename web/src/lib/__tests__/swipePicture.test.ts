import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { keepSwipePicture } from '@/lib/swipePicture'

describe('keepSwipePicture', () => {
  let mode = ''
  beforeAll(() => {
    Object.defineProperty(history, 'scrollRestoration', { configurable: true, get: () => mode, set: (v: string) => (mode = v) })
    keepSwipePicture()
  })
  beforeEach(() => void vi.useFakeTimers())

  it('leaves the picture usable once the page is up', () => {
    mode = 'manual'
    dispatchEvent(new Event('pageshow'))
    vi.runAllTimers()
    expect(mode).toBe('auto')
  })

  it('keeps the browser from scrolling as Back is handled, for the router’s listener too', () => {
    mode = 'auto'
    let seen = ''
    addEventListener('popstate', () => (seen = mode), { once: true })
    dispatchEvent(new Event('popstate'))
    expect([seen, mode]).toEqual(['manual', 'manual'])
    vi.runAllTimers()
    expect(mode).toBe('auto')
  })

  it('leaves a closing page to the router', () => {
    mode = 'auto'
    dispatchEvent(new Event('pagehide'))
    vi.runAllTimers()
    expect(mode).toBe('manual')
  })
})
