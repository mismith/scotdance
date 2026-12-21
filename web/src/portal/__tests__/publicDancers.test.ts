import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it('lists two dancers who share a name, with where each is from', async () => {
  vi.stubEnv('DEV', false)
  const people = { aaaaaaaaaaaaaaaaaaaa: { id: 'aaaaaaaaaaaaaaaaaaaa', name: 'Isla Fraser', location: 'Calgary' }, bbbbbbbbbbbbbbbbbbbb: { id: 'bbbbbbbbbbbbbbbbbbbb', name: 'Isla Fraser', location: 'Halifax' } }
  vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(url.includes('searchAll')
    ? { result: { dancers: { grouped_hits: [{ group_key: ['Isla Fraser'] }] } } }
    : { ...people.aaaaaaaaaaaaaaaaaaaa, people })))
  const { findPublicDancers } = await import('../publicDancers')
  expect(await findPublicDancers('Isla Fraser')).toEqual([
    { id: 'aaaaaaaaaaaaaaaaaaaa', name: 'Isla Fraser', from: 'Calgary' },
    { id: 'bbbbbbbbbbbbbbbbbbbb', name: 'Isla Fraser', from: 'Halifax' },
  ])
})
