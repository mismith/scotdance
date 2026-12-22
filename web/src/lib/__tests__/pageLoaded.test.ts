import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Chat, analytics and other pages' code wait for the page's own data.

async function fresh() {
  vi.resetModules()
  const { pageLoaded, reading } = await import('@/lib/pageLoaded')
  const loaded = vi.fn()
  void pageLoaded.then(loaded)
  return { reading, loaded }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('pageLoaded', () => {
  it('waits for every read, however long', async () => {
    const { reading, loaded } = await fresh()
    const [a, b] = [reading(), reading()]
    a()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(loaded).not.toHaveBeenCalled()
    b()
    await vi.advanceTimersByTimeAsync(1000)
    expect(loaded).toHaveBeenCalledOnce()
  })

  it('counts a read that follows straight on from another', async () => {
    const { reading, loaded } = await fresh()
    reading()()
    await vi.advanceTimersByTimeAsync(50)
    const next = reading()
    await vi.advanceTimersByTimeAsync(5000)
    expect(loaded).not.toHaveBeenCalled()
    next()
    await vi.advanceTimersByTimeAsync(1000)
    expect(loaded).toHaveBeenCalledOnce()
  })

  it('counts each read once, even if it ends twice', async () => {
    const { reading, loaded } = await fresh()
    const [a] = [reading(), reading()]
    a()
    a()
    await vi.advanceTimersByTimeAsync(5000)
    expect(loaded).not.toHaveBeenCalled()
  })
})
