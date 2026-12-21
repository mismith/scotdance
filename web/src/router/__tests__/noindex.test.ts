import { describe, expect, it, vi } from 'vitest'
import robots from '../../../public/robots.txt?raw'

// Which pages search engines are told not to index: the ones with dancers'
// names. Competitions themselves, and judges and pipers, stay findable.
// robots.txt keeps every other crawler off the same pages.

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({}) }))
vi.mock('@/lib/deviceHistory', () => ({
  ROUTE_INFO_KEY: 'route-info',
  SCROLL_POSITIONS_KEY: 'scroll-positions',
}))

const { router } = await import('@/router')
const noindex = (path: string) => !!router.resolve(path).meta.noindex

/** Whether robots.txt keeps this crawler off a path (Disallow only, `*` as a wildcard). */
function blocked(path: string, agent = '*') {
  const group = robots.split('\n\n').find((g) => g.split('\n').includes(`User-agent: ${agent}`))
  if (!group) throw new Error(`robots.txt has no group for ${agent}`)
  return [...group.matchAll(/^Disallow: *(\S+)$/gm)].some(([, rule]) =>
    new RegExp(`^${rule.split('*').map(RegExp.escape).join('.*')}`).test(path),
  )
}

describe('noindex routes', () => {
  it.each([
    '/dancers',
    '/dancers/d1/info',
    '/search?q=smith',
    '/connect-ai',
    '/competitions/c1/dancers',
    '/competitions/c1/dancers/d1',
    '/competitions/c1/results/g1',
    '/competitions/c1/results/trophy-events/t1',
  ])('hides %s', (path) => {
    expect(noindex(path)).toBe(true)
    expect(blocked(path)).toBe(true)
    // Search engines have to open it to see the noindex.
    expect(blocked(path, 'Googlebot')).toBe(false)
  })

  it.each([
    '/',
    '/competitions',
    '/competitions/c1/info',
    '/competitions/c1/schedule',
    '/competitions/c1/results',
    '/venues/v1/info',
    '/judges/j1/info',
    '/pipers/p1/info',
    '/ai',
  ])('keeps %s', (path) => {
    expect(noindex(path)).toBe(false)
    expect(blocked(path)).toBe(false)
  })

  it.each(['/mcp', '/oauth/authorize', '/.well-known/oauth-protected-resource', '/embed.js'])(
    'leaves %s to every crawler',
    (path) => expect(blocked(path)).toBe(false),
  )
})
