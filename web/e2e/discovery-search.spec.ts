import { expect as baseExpect, test, type Page } from '@playwright/test'
import { uid } from './support/emulator'
import { DANCER, JUDGE, nameOf } from './support/legacy'
import { retry } from './support/retry'
import { removeCompetition, seedCompetition, type SeededCompetition } from './support/seed'

// The dev server is shared and busy during a full run: give page loads time.
const expect = baseExpect.configure({ timeout: 20_000 })

// Search (Typesense through the searchAll function): by name across every
// competition, and by number within one. By-name tests use the emulator's
// legacy data (read only, people by id); by-number seeds one small competition.

let judge = ''
let dancer = ''
test.beforeAll(async () => {
  judge = await nameOf('judges', JUDGE)
  dancer = await nameOf('dancers', DANCER)
})

const searchBox = (page: Page) => page.getByRole('searchbox', { name: 'Search' })
const results = (page: Page, heading: string) =>
  page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: new RegExp(`^${heading}\\b`) }) })

async function search(page: Page, q: string) {
  await page.goto('/search')
  await searchBox(page).fill(q)
}

test('finds a dancer by name and opens their page', { tag: '@seed' }, async ({ page }) => {
  const q = dancer.toLowerCase()
  await search(page, q)
  // A real link (cmd-click opens a tab), once its page is known.
  const row = results(page, 'Dancers').getByRole('link', { name: new RegExp(dancer) })
  await expect(row).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/search\\?q=${encodeURIComponent(q.split(' ')[0])}`))
  await row.click()
  await expect(page).toHaveURL(/\/dancers\/[^/]+\/info$/)
  await expect(page.getByRole('heading', { level: 1, name: dancer })).toBeVisible()
  // Back returns to the same search, and the button says so.
  const back = page.getByRole('button', { name: 'Back to Search' })
  await expect(back).toBeVisible()
  await back.click()
  await expect(page).toHaveURL(new RegExp(`/search\\?q=${encodeURIComponent(q.split(' ')[0])}`))
  await expect(searchBox(page)).toHaveValue(q)
})

test('finds a judge and a competition', { tag: '@seed' }, async ({ page }) => {
  await search(page, judge.toLowerCase())
  await results(page, 'Judges').getByRole('link', { name: new RegExp(judge) }).click()
  await expect(page).toHaveURL(/\/judges\/[^/]+\/info$/)
  await expect(page.getByRole('heading', { level: 1, name: judge })).toBeVisible()

  await search(page, 'nationals')
  await results(page, 'Competitions').getByRole('link', { name: /Nationals/ }).first().click()
  await expect(page).toHaveURL(/\/competitions\/-L9Sc9TQWQclq_7oA3ij\/info$/)
})

test('finds a venue and opens its page', { tag: '@seed' }, async ({ page }) => {
  await search(page, 'telus')
  await results(page, 'Places').getByRole('link', { name: /Telus Convention Centre/ }).first().click()
  await expect(page).toHaveURL(/\/venues\/[^/]+\/info$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Telus Convention Centre' })).toBeVisible()
})

test('a misspelled dancer can be reported, with the message started', { tag: '@seed' }, async ({ page }) => {
  // A stand-in for the chat (nothing goes to the real one): it opens, and keeps the message typed in.
  await page.route(/crisp\.chat/, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `{
        const opened = []
        const run = ([verb, what, args]) => {
          if (verb === 'on' && what === 'chat:opened') opened.push(args)
          if (verb === 'do' && what === 'chat:open') opened.flat().forEach((fn) => fn())
          if (verb === 'set' && what === 'message:text') window.typedIn = args[0]
        }
        const queue = window.$crisp
        window.$crisp = { push: run, is: () => false, get: () => null }
        queue.forEach(run)
      }`,
    }),
  )
  await search(page, dancer)
  await results(page, 'Dancers').getByRole('button', { name: 'Report it' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { typedIn?: string }).typedIn)).toContain(`I searched for “${dancer}”`)
})

test('finds a town and shows its competitions', { tag: '@seed' }, async ({ page }) => {
  await search(page, 'calgary')
  // The town (venues named after it, like Calgary Life Church, show too).
  await expect(results(page, 'Places').getByRole('button', { name: /^Calgary AB\b/ })).toBeVisible()
})

test('says so when nothing matches', async ({ page }) => {
  await search(page, 'zzzzqqqxx')
  await expect(page.getByText('Nothing matches “zzzzqqqxx”.')).toBeVisible()
  await expect(page.getByText('Check the spelling, or try just a first or last name.')).toBeVisible()
})

test('odd characters are searched as text, never break the page', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto('/search')
  for (const q of ['O’Neill', 'Ó Briain', '<img src=x onerror=alert(1)>', '100%', 'a\\b', '"quoted"', '#12', '   ']) {
    await searchBox(page).fill(q)
    await page.waitForTimeout(600)
    await expect(page.getByRole('heading', { level: 1, name: 'Search' })).toBeVisible()
  }
  await expect(page.locator('img[src="x"]')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('remembers recent searches until cleared', { tag: '@seed' }, async ({ page }) => {
  const first = dancer.split(' ')[0]
  await search(page, first)
  await expect(results(page, 'Dancers')).toBeVisible()
  // Recorded once typing pauses.
  await page.waitForTimeout(2500)
  await page.getByRole('button', { name: 'Clear search' }).click()
  const recent = results(page, 'Recent')
  await expect(recent.getByRole('button', { name: first })).toBeVisible()
  await recent.getByRole('button', { name: first }).click()
  await expect(searchBox(page)).toHaveValue(first)
  await page.getByRole('button', { name: 'Clear search' }).click()
  await recent.getByRole('button', { name: 'Clear' }).click()
  await expect(results(page, 'Recent')).toHaveCount(0)
})

test.describe('a number', () => {
  test.describe.configure({ mode: 'serial' })
  let comp: SeededCompetition
  const id = uid('search')
  test.beforeAll(async () => {
    comp = await retry(() => seedCompetition({ id, dancersPerGroup: 2, resultsForGroups: 0, startOffset: 0 }))
  })
  test.afterAll(async () => {
    await retry(() => removeCompetition(id))
  })

  test('finds a dancer by the number on their card', async ({ page }) => {
    const dancer = comp.dancers[0]
    // Choosing the competition is search-number.spec's job: a link picks it here.
    await page.goto(`/search?q=${dancer.number}&in=${comp.id}`)
    const row = page.getByRole('link', { name: new RegExp(`${dancer.firstName} ${dancer.lastName}`) })
    await expect(row).toBeVisible()
    await row.click()
    await expect(page).toHaveURL(new RegExp(`/competitions/${comp.id}/dancers/${dancer.id}$`))
  })

  test('an unknown number says so, and a name isn’t taken for one', async ({ page }) => {
    await page.goto(`/search?q=98765&in=${comp.id}`)
    await expect(page.getByText(`No dancer with number 98765 at ${comp.name}.`)).toBeVisible()
    await searchBox(page).fill('9x')
    await expect(page.getByRole('button', { name: /^Looking in/ })).toHaveCount(0)
    await expect(page).not.toHaveURL(/in=/)
  })
})

test('with no competition on around now, a number says so', async ({ page }) => {
  await page.goto('/search?q=98765&now=2031-02-01')
  await expect(page.getByText('No competitions on right now')).toBeVisible()
})
