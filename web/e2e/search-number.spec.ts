import { expect as baseExpect, test, type Page } from '@playwright/test'
import { dbRemove, dbSet, ensureUser, signIn, uid } from './support/emulator'
import { retry } from './support/retry'
import { isoDay, removeCompetition, seedCompetition, type SeededCompetition } from './support/seed'

// The dev server is shared and busy during a full run: give page loads time.
const expect = baseExpect.configure({ timeout: 20_000 })

// Digits typed into Search are a number on someone's card, looked up in one
// competition: the likeliest, shown as a chip under the field, which opens a sheet of the rest that filters as you
// type. Everything here is dated around a day years ago (each project its
// own), and the app is told that's today (?now=), so no other test's
// competitions get in the way.

test.describe.configure({ mode: 'serial' })
test.use({ timezoneId: 'America/Edmonton' })

const tag = uid('sn').slice(-5)
let anchor = 0 // days from today to the pretend today
let today: SeededCompetition // two days, starting on the pretend today, with dancers
const listings: Record<'next' | 'alerts' | 'far', { id: string; name: string }> = {
  next: { id: `sn-next-${tag}`, name: `Number Next Games ${tag}` },
  alerts: { id: `sn-alerts-${tag}`, name: `Number Bell Games ${tag}` },
  far: { id: `sn-far-${tag}`, name: `Faraway Fling ${tag}` },
}
const fillers = [-3, 4, -8, 12, -15].map((days, i) => ({ id: `sn-filler${i}-${tag}`, days }))

/** Just the listing (no dancers): enough to be a choice, and light on triggers. */
async function seedListing(id: string, name: string, days: number) {
  await dbSet(`competitions/${id}`, {
    name,
    date: isoDay(anchor + days),
    location: 'Halifax, NS',
    country: 'CA',
    published: true,
    listed: true,
  })
  await dbSet(`competitions:published/${id}`, true)
}

test.beforeAll(async ({}, info) => {
  test.setTimeout(120_000)
  anchor = -(info.project.name === 'phone' ? 4400 : 3650) - Math.floor(Math.random() * 300)
  today = await retry(() =>
    seedCompetition({ id: `sn-today-${tag}`, name: `Number Today Games ${tag}`, startOffset: anchor, dancersPerGroup: 1, resultsForGroups: 0 }),
  )
  await retry(() => seedListing(listings.next.id, listings.next.name, 2))
  await retry(() => seedListing(listings.alerts.id, listings.alerts.name, 20))
  await retry(() => seedListing(listings.far.id, listings.far.name, 25))
  for (const f of fillers) await retry(() => seedListing(f.id, `Number Filler ${f.days} ${tag}`, f.days))
})

test.afterAll(async () => {
  test.setTimeout(120_000)
  for (const id of [`sn-today-${tag}`, ...Object.values(listings).map((l) => l.id), ...fillers.map((f) => f.id)]) {
    await retry(() => removeCompetition(id))
  }
})

// With a number no one has typed, unless the test says otherwise.
const open = (page: Page, query = '', days = 0) => page.goto(`/search?q=99999&now=${isoDay(anchor + days)}${query}`)
// The competition it looks in is a chip under the field; it opens a picker.
const chip = (page: Page) => page.getByRole('button', { name: /^Looking in/ })
const sheet = (page: Page) => page.locator('dialog[open]')
const numberBox = (page: Page) => page.getByRole('searchbox', { name: 'Search', exact: true })
const inAddress = (id: string) => new RegExp(`[?&]in=${id}(&|$)`)
async function pick(page: Page, name: string) {
  await chip(page).click()
  await sheet(page).getByRole('radio', { name: new RegExp(name) }).click()
  await expect(sheet(page)).toHaveCount(0)
}

test('starts on today’s competition and finds a dancer by the number on their card', async ({ page }) => {
  await open(page)
  await expect(chip(page)).toContainText(today.name)
  await expect(chip(page)).toContainText('Today')
  await expect(page).toHaveURL(inAddress(today.id))

  const dancer = today.dancers[0]
  await numberBox(page).fill(dancer.number)
  const result = page.getByRole('link', { name: new RegExp(`${dancer.firstName} ${dancer.lastName}`) })
  await expect(result).toBeVisible()
  await result.click()
  await expect(page).toHaveURL(new RegExp(`/competitions/${today.id}/dancers/${dancer.id}$`))
})

test('day 2 of a two-day competition still counts as today', async ({ page }) => {
  await open(page, '', 1)
  await expect(chip(page)).toContainText(today.name)
  await expect(chip(page)).toContainText('Today')
})

test('switching competition: the results and the address follow', async ({ page }) => {
  await open(page)
  await numberBox(page).fill(today.dancers[0].number)
  await expect(page.getByRole('link', { name: new RegExp(today.dancers[0].lastName) })).toBeVisible()

  await pick(page, listings.next.name)
  await expect(chip(page)).toContainText(listings.next.name)
  await expect(page).toHaveURL(inAddress(listings.next.id))
  await expect(page.getByText(`The dancer list for ${listings.next.name} hasn’t been posted yet.`)).toBeVisible()

  await pick(page, today.name)
  await expect(chip(page)).toContainText(today.name)
  await expect(page).toHaveURL(inAddress(today.id))
  await expect(page.getByRole('link', { name: new RegExp(today.dancers[0].lastName) })).toBeVisible()
})

test('every competition near today is in the picker, and typing finds one', async ({ page }) => {
  await open(page)
  await expect(chip(page)).toContainText(today.name)

  await chip(page).click()
  await expect(sheet(page).getByRole('heading', { name: 'Today' })).toBeVisible()
  await expect(sheet(page).getByRole('heading', { name: 'Coming up' })).toBeVisible()
  await expect(sheet(page).getByRole('heading', { name: 'Earlier' })).toBeVisible()
  await expect(sheet(page).getByRole('radio')).toHaveCount(9)
  await expect(sheet(page).getByRole('radio', { checked: true })).toContainText(today.name)

  await sheet(page).getByRole('searchbox', { name: 'Find a competition' }).fill('faraway')
  await expect(sheet(page).getByRole('radio')).toHaveCount(1)
  await sheet(page).getByRole('radio', { name: new RegExp(listings.far.name) }).click()
  await expect(sheet(page)).toHaveCount(0)
  await expect(chip(page)).toContainText(listings.far.name)
  await expect(page).toHaveURL(inAddress(listings.far.id))
})

test('nothing matching says so', async ({ page }) => {
  await open(page)
  await chip(page).click()
  await sheet(page).getByRole('searchbox', { name: 'Find a competition' }).fill('zzqx')
  await expect(sheet(page).getByText('No competition matches “zzqx”.')).toBeVisible()
  await expect(sheet(page).getByRole('radio')).toHaveCount(0)
})

test('a link opens on its competition, and an old one falls back to today’s', async ({ page }) => {
  await open(page, `&in=${listings.far.id}`)
  await expect(chip(page)).toContainText(listings.far.name)
  await page.reload()
  await expect(chip(page)).toContainText(listings.far.name)
  await expect(page).toHaveURL(inAddress(listings.far.id))

  await open(page, '&in=no-such-competition')
  await expect(chip(page)).toContainText(today.name)
  await expect(page).toHaveURL(inAddress(today.id))
})

test('works from the keyboard: the chip opens the picker, Enter picks the match', async ({ page }) => {
  await open(page)
  await chip(page).focus()
  await page.keyboard.press('Enter')
  const filter = sheet(page).getByRole('searchbox', { name: 'Find a competition' })
  await filter.focus()
  await filter.pressSequentially('faraway')
  await page.keyboard.press('Enter')
  await expect(sheet(page)).toHaveCount(0)
  await expect(chip(page)).toContainText(listings.far.name)
})

// A competition's alerts never pin it anywhere (ADR 0008): the picker goes
// by your dancers, not your alerts.
test('a competition with alerts on isn’t marked in the picker', async ({ page }) => {
  const email = `sn-${tag}@example.test`
  const userId = await ensureUser(email)
  await dbSet(`users:favorites/${userId}/competitions/${listings.alerts.id}`, true)
  try {
    await signIn(page, email)
    await open(page)
    await expect(chip(page)).toContainText(today.name)
    await chip(page).click()
    const row = sheet(page).getByRole('radio', { name: new RegExp(listings.alerts.name) })
    await expect(row).toBeVisible()
    await expect(row).not.toContainText(/Following|Notifications on/)
  } finally {
    await dbRemove(`users:favorites/${userId}`)
  }
})
