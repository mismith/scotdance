import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/firebase', () => ({ auth: {} }))

describe('errors before Sentry has loaded', () => {
  beforeEach(() => vi.resetModules())

  it('wait, then go in order, and later ones go straight there', async () => {
    const { reportError, sendErrorsTo } = await import('@/lib/errors')
    const sent: unknown[] = []
    reportError('first', { info: 'setup' })
    reportError('second')
    sendErrorsTo((e, details) => sent.push([e, details]))
    reportError('third')
    expect(sent).toEqual([['first', { info: 'setup' }], ['second', undefined], ['third', undefined]])
  })

  it('stop piling up when Sentry never loads', async () => {
    const { reportError, sendErrorsTo } = await import('@/lib/errors')
    for (let i = 0; i < 100; i++) reportError(i)
    const send = vi.fn()
    sendErrorsTo(send)
    expect(send).toHaveBeenCalledTimes(20)
  })
})

describe('what a report leaves out', () => {
  it('ids in the path of a save that failed', async () => {
    const { pathShape } = await import('@/lib/errors')
    expect(pathShape('competitions:data/-OhzXA2kDPjzZSqjWSDo/dancers/-Oo16NcRxjdz7482qI_d/firstName')).toBe('competitions:data/*/dancers/*/firstName')
    expect(pathShape('users:favorites/abcdefghijklmnopqrstuvwxyz12/dancers')).toBe('users:favorites/*/dancers')
  })

  it('what someone searched for, headers and cookies', async () => {
    const { scrubEvent } = await import('@/lib/sentry')
    const event = scrubEvent({
      type: undefined,
      request: { url: 'https://scotdance.app/search?q=Jane+Doe#x', query_string: 'q=Jane+Doe', headers: { Referer: 'https://scotdance.app/?q=Jane' } },
      transaction: '/search?q=Jane+Doe',
      extra: { arguments: ['Jane Doe'], info: 'setup' },
    })
    expect(event.request).toEqual({ url: 'https://scotdance.app/search' })
    expect(event.transaction).toBe('/search')
    expect(event.extra).toEqual({ info: 'setup' })
  })

  it('everything before the error but the pages visited', async () => {
    const { scrubBreadcrumb } = await import('@/lib/sentry')
    expect(scrubBreadcrumb({ category: 'ui.click', message: 'button[aria-label="Favourite Jane Doe"]' })).toBeNull()
    expect(scrubBreadcrumb({ category: 'console', message: 'Jane Doe' })).toBeNull()
    expect(scrubBreadcrumb({ category: 'fetch', data: { url: 'https://x/?q=Jane' } })).toBeNull()
    expect(scrubBreadcrumb({ category: 'navigation', data: { from: '/search?q=Jane', to: '/dancers/1/info' } })?.data).toEqual({ from: '/search', to: '/dancers/1/info' })
  })
})

describe('a browser too old for v4', () => {
  const init = vi.fn()
  const captureMessage = vi.fn()

  /** Start Sentry in a browser with or without popovers, and give back its filter. */
  async function start(proto: object) {
    vi.resetModules()
    vi.clearAllMocks()
    vi.doMock('@sentry/capacitor', () => ({ init, captureMessage, captureException: vi.fn(), setUser: vi.fn() }))
    vi.doMock('firebase/auth', () => ({ onAuthStateChanged: vi.fn() }))
    vi.doMock('@/lib/native', () => ({ isNative: true, platform: 'android' }))
    vi.stubGlobal('HTMLElement', { prototype: proto })
    const { startSentry } = await import('@/lib/sentry')
    startSentry()
    return init.mock.calls[0]![0].beforeSend as (event: object) => object | null
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.doUnmock('@sentry/capacitor')
    vi.doUnmock('firebase/auth')
    vi.doUnmock('@/lib/native')
  })

  it('is noted once, quietly, and none of its errors go', async () => {
    const beforeSend = await start({})
    expect(captureMessage.mock.calls).toEqual([['Browser too old for v4', 'info']])
    expect(beforeSend({ message: 'Browser too old for v4' })).not.toBeNull()
    expect(beforeSend({ exception: { values: [{ value: 'x.at is not a function' }] } })).toBeNull()
  })

  it('and a new enough one sends its errors as ever', async () => {
    const beforeSend = await start({ popover: null })
    expect(captureMessage).not.toHaveBeenCalled()
    expect(beforeSend({ exception: { values: [{ value: 'a real bug' }] } })).not.toBeNull()
  })
})
