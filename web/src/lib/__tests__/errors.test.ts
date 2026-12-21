import { beforeEach, describe, expect, it, vi } from 'vitest'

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
