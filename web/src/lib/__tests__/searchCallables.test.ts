// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

// v3's search callable, searchDancers (v4's is memorySearch.test.ts), takes a name
// to find and nothing else: anyone can sign up, and dancers are mostly
// minors, so no caller may list every dancer or read more of an entry than
// the app shows.

/** Typesense search params: untyped JSON. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

const searched: Json[] = []
let answer: (search: Json) => Json = () => ({ found: 0 })
let failure: Json = null
vi.mock('../../../../functions/src/utility/typesense', () => ({
  getTypesenseSearch: () => ({
    multiSearch: {
      perform: async ({ searches }: { searches: Json[] }) => {
        searched.push(...searches)
        if (failure) throw failure
        return { results: searches.map((s) => answer(s)) }
      },
    },
  }),
}))

const { getOnSearch, searchDocs } = await import('../../../../functions/src/dancers')

const data: Record<string, unknown> = {
  'competitions:published': { c1: true },
  'competitions:listed': { c2: true },
}
const db = {
  child: (path: string) => ({ get: async () => ({ val: () => data[path] ?? null }) }),
}
const signedIn = { auth: { uid: 'u1' } }
const wildcards = ['*', ' * ', '**', '-isla', '*-isla', '.', '', '   ', 42, undefined]

beforeEach(() => {
  searched.length = 0
  failure = null
  answer = () => ({ found: 0 })
})

describe('searchDancers', () => {
  const search = getOnSearch(db)

  it('takes only the q from the caller, as v3 sends it', async () => {
    await search(
      {
        q: ' isla ',
        page: 40,
        per_page: 250,
        group_limit: 1,
        include_fields: 'birthdate',
        facet_by: '$name',
        filter_by: '',
      },
      signedIn,
    )
    expect(searched).toEqual([
      {
        collection: 'dancers',
        q: 'isla',
        query_by: 'name',
        filter_by: 'competitionId:[`c1`]',
        group_by: 'name',
        group_limit: 99,
        per_page: 99,
        include_fields:
          'id,entryId,competitionId,name,firstName,lastName,number,groupId,location,website',
      },
    ])
  })

  it('turns away a q that would match everyone', async () => {
    for (const q of wildcards) {
      await expect(search({ q }, signedIn), String(q)).rejects.toMatchObject({
        code: 'invalid-argument',
      })
    }
    await expect(search(null, signedIn)).rejects.toMatchObject({
      code: 'invalid-argument',
    })
    expect(searched).toEqual([])
  })

  it('answers with the $name and $competitionId v3 reads', async () => {
    const doc = { id: 'd1', competitionId: 'c1', name: 'Isla Ross', firstName: 'Isla' }
    answer = () => ({ found: 1, grouped_hits: [{ group_key: ['Isla Ross'], hits: [{ document: doc }] }] })
    expect(await search({ q: 'isla' }, signedIn)).toEqual({
      found: 1,
      grouped_hits: [
        {
          group_key: ['Isla Ross'],
          hits: [{ document: { id: 'd1', $competitionId: 'c1', $name: 'Isla Ross', firstName: 'Isla' } }],
        },
      ],
    })
  })

  it('still needs someone signed in', async () => {
    await expect(search({ q: 'isla' }, {})).rejects.toMatchObject({
      code: 'unauthenticated',
    })
  })
})

describe('what search holds for an entry', () => {
  it('is always under its own id', () => {
    const at = { dancerId: 'd1', competitionId: 'c1' }
    expect(searchDocs({ id: 'd2', competitionId: 'c2', firstName: 'Isla', lastName: 'Ross' }, at)).toMatchObject([
      { id: 'd1', competitionId: 'c1', name: 'Isla Ross' },
    ])
  })
})

describe('a search that fails', () => {
  it('tells the caller so, and nothing about the request', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    failure = Object.assign(new Error('timeout of 10000ms exceeded'), {
      code: 'ECONNABORTED',
      config: { headers: { 'X-TYPESENSE-API-KEY': 'the-key' }, url: 'https://search.example.test' },
    })
    const error = await getOnSearch(db)({ q: 'isla' }, signedIn).catch((e: Json) => e)
    expect(error).toMatchObject({ code: 'unavailable' })
    expect(error.details).toBeUndefined()
    expect(JSON.stringify([error, error.message])).not.toMatch(/the-key|example\.test|10000ms/)
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/the-key/)
    logged.mockRestore()
  })
})
