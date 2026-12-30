import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CompetitionListItem } from '@/composables/useCompetitions'

const guess = vi.hoisted(() => ({ country: 'CA' as string | null }))
vi.mock('@/lib/locale', () => ({ guessUserCountry: () => guess.country }))

const calgary = { id: 'a', country: 'CA', lat: 51.05, lng: -114.07 } as CompetitionListItem
const windsor = { id: 'b', country: 'CA', lat: 42.31, lng: -83.04 } as CompetitionListItem
const albany = { id: 'c', country: 'US', lat: 42.65, lng: -73.75 } as CompetitionListItem
const all = [calgary, windsor, albany]

// A fresh page: the filter keeps its state per module.
async function open(country: string | null) {
  guess.country = country
  vi.resetModules()
  return (await import('@/composables/useLocationFilter')).useLocationFilter()
}
const flags = (f: Awaited<ReturnType<typeof open>>, list = all) => list.filter(f.flagsFor(list)).map((c) => c.id)

describe('flagsFor', () => {
  beforeEach(() => localStorage.clear())

  it('flags every row while their country is only a guess, even with it picked in the filter', async () => {
    const f = await open('CA')
    f.setRegion({ country: 'CA' })
    f.setWorldwide()
    f.rememberCountry(all)
    expect(flags(f)).toEqual(['a', 'b', 'c'])
  })

  it('flags only the ones abroad once Near me finds them, and on later visits', async () => {
    const f = await open('CA')
    f.coords.value = { lat: 51, lng: -114 }
    f.rememberCountry(all)
    expect(flags(f)).toEqual(['c'])
    await new Promise((r) => setTimeout(r))
    expect(flags(await open('CA'))).toEqual(['c'])
    // Somewhere else since: back to not knowing.
    expect(flags(await open('GB'))).toEqual(['a', 'b', 'c'])
  })

  it('doesn’t take Detroit for Canada because Windsor is nearest', async () => {
    const f = await open('US')
    f.coords.value = { lat: 42.33, lng: -83.05 }
    f.rememberCountry(all)
    expect(flags(f)).toEqual(['a', 'b', 'c'])
  })

  it('flags nothing when it’s all one country', async () => {
    expect(flags(await open('GB'), [calgary, windsor])).toEqual([])
  })
})
