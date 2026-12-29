// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { clockIn, clockInstant, clockText, publishAlerts, publishClock } from '@shared/publishTime'

describe('publish times', () => {
  it('reads the night before and that morning from the date', () => {
    expect(publishClock('night', '2027-07-17')).toBe('2027-07-16T20:00')
    expect(publishClock('morning', '2027-07-17')).toBe('2027-07-17T07:00')
    expect(publishClock('night', '2027-03-01')).toBe('2027-02-28T20:00')
  })

  it('takes a day and time as it is, whatever the date', () => {
    expect(publishClock('2027-07-15T18:30', '2027-07-17')).toBe('2027-07-15T18:30')
    expect(publishClock('2027-07-15T18:30', null)).toBe('2027-07-15T18:30')
  })

  it('is nothing when it can’t be read, or follows a date there isn’t', () => {
    for (const v of [null, undefined, '', 'noon', true, 5, '2027-02-31T10:00', '2027-07-15T25:00', 'toString']) expect(publishClock(v, '2027-07-17')).toBeNull()
    expect(publishClock('night', null)).toBeNull()
    expect(publishClock('night', '2027-13-40')).toBeNull()
  })

  it('is where the competition is held, through clock changes', () => {
    expect(clockInstant('2027-07-16T20:00', 'America/Edmonton')).toBe(Date.parse('2027-07-17T02:00:00Z'))
    // Not Edmonton: Alberta stopped changing its clocks in 2026, which only newer Nodes know.
    expect(clockInstant('2027-01-16T20:00', 'America/Denver')).toBe(Date.parse('2027-01-17T03:00:00Z'))
    expect(clockInstant('2027-07-16T20:00', 'Australia/Sydney')).toBe(Date.parse('2027-07-16T10:00:00Z'))
    // The night the clocks go forward in Toronto (March 14, 2027), either side.
    expect(clockInstant('2027-03-13T20:00', 'America/Toronto')).toBe(Date.parse('2027-03-14T01:00:00Z'))
    expect(clockInstant('2027-03-14T07:00', 'America/Toronto')).toBe(Date.parse('2027-03-14T11:00:00Z'))
    expect(clockIn(Date.parse('2027-07-17T02:00:00Z'), 'America/Edmonton')).toBe('2027-07-16T20:00')
  })

  it('says it in words', () => {
    expect(clockText('2027-07-16T20:00', { locale: 'en-US' })).toBe('Friday, July 16 at 8 PM')
    expect(clockText('2027-07-16T20:30', { locale: 'en-US', short: true })).toBe('Fri, Jul 16 at 8:30 PM')
    expect(clockText('2027-07-16T20:00', { locale: 'en-GB' })).toMatch(/16 July at 20:00$/)
  })

  it('alerts followers unless it’s over, or has no date', () => {
    const now = Date.parse('2027-07-17T18:00:00Z')
    for (const date of ['2027-07-16', '2027-07-17', '2027-09-01', Date.parse('2027-07-18T06:00:00Z')]) expect(publishAlerts(date, now)).toBe(true)
    for (const date of ['2027-07-15', '2019-07-17', '', null, undefined, 'soon']) expect(publishAlerts(date, now)).toBe(false)
  })
})
