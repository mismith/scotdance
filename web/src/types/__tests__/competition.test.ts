import { describe, expect, it } from 'vitest'
import { hasAge } from '@/types/competition'

describe('hasAge', () => {
  it.each([
    'Beginner 7 & U',
    'Beginner 7&under',
    'Novice 10 & Under 12 Years',
    'Novice 12yrs',
    'Premier 16 Years & Over',
    'Premier 7 & U11yrs',
    'Premier 16+',
    'Premier 14',
    'Beginner 9',
    'Intermediate 12-13',
    'Intermediate 12 to 13',
    'Primary Under 7',
    'Novice U12',
  ])('finds one in "%s"', (name) => expect(hasAge(name)).toBe(true))

  it.each([
    '',
    // Manage's common categories.
    'Primary',
    'Beginner',
    'Novice',
    'Intermediate',
    'Premier',
    'Restricted Premier',
    'Premier Special',
    // Others organisers use.
    'Premier Broadsword Special',
    'Jr Solo Choreography',
    'Premier 2',
    'Premier Open 2026',
    'Novice & Intermediate',
  ])('finds none in "%s"', (name) => expect(hasAge(name)).toBe(false))
})
