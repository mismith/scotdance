import { PUBLISH_LATE_MS, clockText, publishClock } from '@shared/publishTime'
import { parseDate } from '@/lib/format'
import { nowMs } from '@/lib/now'
import type { Competition } from '@/types/competition'

// When a competition publishes itself (@shared/publishTime, ADR 0024), as the
// app says it. The time is local where it's held, like the rest of its
// schedule. The server does the publishing (functions/src/publishTimes.ts).

const pad = (n: number) => String(n).padStart(2, '0')
/** A moment as this device's clock has it: "2027-07-16T20:00". */
export const deviceClock = (at: number) => {
  const d = new Date(at)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** The day it's held, "YYYY-MM-DD". */
export function heldOn(date: Competition['date'] | string | null | undefined): string | null {
  if (!date) return null
  const d = parseDate(date)
  return Number.isNaN(d.getTime()) ? null : deviceClock(d.getTime()).slice(0, 10)
}

type Timed = Pick<Competition, 'date' | 'listed' | 'published' | 'publishTime'>

/** When it's set to publish itself, as a clock time. Null when it isn't, or that's long gone. */
export function publishTimeOf(c: Timed | null | undefined): string | null {
  if (!c || c.published === true || c.listed !== true) return null
  const clock = publishClock(c.publishTime, heldOn(c.date))
  return clock && clock > deviceClock(nowMs() - PUBLISH_LATE_MS) ? clock : null
}

/** "Friday, July 16 at 8 PM", or `short`: "Fri, Jul 16 at 8 PM". */
export const publishTimeText = (clock: string, short = false) => clockText(clock, { short })
