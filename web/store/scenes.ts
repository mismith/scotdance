/// <reference lib="dom" />
// What each store shot shows of the app: where to go, and anything to do
// first.
import type { Page } from '@playwright/test'
import type { Device } from './devices.ts'
import { TODAY_ID, personId } from './demo.ts'

export interface Scene {
  id: string
  /** The app's path, or how to find it (some ids are made by the seed). */
  path: string | (() => Promise<string>)
  devices?: Device['id'][]
  prepare?: (page: Page, device: Device) => Promise<void>
  /** Pretend it's this day instead of the demo day. */
  now?: string
}

export const SCENES: Scene[] = [
  // Freya's Juvenile World Championship final: the Fling's placings are in.
  {
    id: 'results',
    path: `/competitions/${TODAY_ID}/results/${TODAY_ID}-grp-world-juv/${TODAY_ID}-dance-fling`,
    // It opens scrolled to the Fling, which on a short screen hides the title.
    prepare: (page) => page.evaluate(() => scrollTo(0, 0)),
  },
  { id: 'home', path: '/' },
  // Her final: when it starts, the platform, and where she is in it.
  { id: 'schedule', path: `/competitions/${TODAY_ID}/schedule/${TODAY_ID}-day3/${TODAY_ID}-day3-b2/${TODAY_ID}-day3-b2-e1` },
  // On Cowal's first day: the calendar lists a competition on the day it starts.
  { id: 'calendar', path: '/competitions?view=calendar', now: '2026-08-27' },
  // Today's placings, then every competition before.
  { id: 'dancer', path: async () => `/dancers/${await personId('Hazel Morrison')}/info` },
  // The organiser's schedule builder, on finals day.
  {
    id: 'builder',
    path: `/competitions/${TODAY_ID}/manage/schedule/${TODAY_ID}-day3`,
    // Show the grid itself, not just the palette above it: scroll the day's
    // first block up under the app bar. Wide, the schedule scrolls in its own
    // pane; on a phone the whole page scrolls.
    prepare: async (page) => {
      await page
        .locator('[data-block]')
        .first()
        .evaluate((el) => {
          let pane = el.parentElement
          while (
            pane &&
            !(
              /(auto|scroll)/.test(getComputedStyle(pane).overflowY) &&
              pane.scrollHeight > pane.clientHeight
            )
          )
            pane = pane.parentElement
          const scroller = pane ?? (document.scrollingElement as HTMLElement)
          const bar = document.querySelector('[data-nav="back"]')?.closest('nav')
          const top = pane ? pane.getBoundingClientRect().top : (bar?.getBoundingClientRect().bottom ?? 0)
          scroller.scrollTop += el.getBoundingClientRect().top - top - 14
        })
    },
  },
  { id: 'overview', path: `/competitions/${TODAY_ID}/info` },
]
