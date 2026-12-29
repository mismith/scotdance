import { expect, test, type Page } from '@playwright/test'
import { account, as, assistant, type Account } from './support/backend'
import { dbGet, dbRemove, dbSet, dbUpdate, ensureUser, grantCompetition, signIn, uid } from './support/emulator'
import { isoDay } from './support/seed'

// A competition that publishes itself (ADR 0024): picking its time in Manage,
// what everyone else is told, who may set one, and what takes it off. (The
// publishing is functionsPublishTimes.test.ts: nothing runs on a schedule here.)

type Logged = { uid?: string; title?: string; kind?: string; competitionId?: string; email?: boolean }
const CALGARY = { lat: 51.0447, lng: -114.0719 }
const made: string[] = []

async function competition(extra: Record<string, unknown> = {}) {
  const id = uid('ptime')
  made.push(id)
  await dbSet(`competitions/${id}`, { name: `Lochside Games ${id.slice(-5)}`, date: isoDay(20), venue: 'Memorial Park', location: 'Calgary, AB', listed: true, ...CALGARY, ...extra })
  await dbSet(`competitions:data/${id}/dancers`, { d1: { firstName: 'Ailsa', lastName: 'Grant', number: '101' } })
  return id
}
test.afterAll(async () => {
  for (const id of made.splice(0)) {
    await dbRemove(`competitions/${id}`)
    await dbRemove(`competitions:data/${id}`)
    await dbRemove(`competitions:permissions/${id}`)
    await dbRemove(`competitionLinks:sync/${id}`)
  }
})

test.describe('the server', () => {
  test.skip(({ isMobile }) => isMobile, 'rules and functions: one layout is enough')
  // The functions emulator can be a while getting to a trigger, behind other tests'.
  test.describe.configure({ timeout: 90_000 })

  let organiser: Account
  test.beforeAll(async () => {
    organiser = await account(`${uid('ptime-organiser')}@example.test`)
  })
  const set = (who: Account, id: string, value: unknown) => as(who, 'PUT', `competitions/${id}/publishTime`, value).then((r) => r.ok)
  const mine = async (extra: Record<string, unknown> = {}) => {
    const id = await competition(extra)
    await grantCompetition(organiser.uid, id)
    return id
  }

  test('someone who runs it picks a time; no one else does, nor an assistant', async () => {
    const id = await mine()
    expect(await set(organiser, id, 'night')).toBe(true)
    expect(await set(organiser, id, '2027-07-15T18:00')).toBe(true)
    for (const bad of ['noon', '', 'nightly', 5, true, '2027-07-15']) expect(await set(organiser, id, bad), String(bad)).toBe(false)
    const stranger = await account(`${uid('ptime-stranger')}@example.test`)
    expect(await set(stranger, id, 'night')).toBe(false)

    const bot = await assistant(organiser)
    expect(await set(bot, id, 'night')).toBe(false)
    // It can still change the rest of it, and publish it now, as before.
    expect((await as(bot, 'PATCH', `competitions/${id}`, { venue: 'Town Hall' })).ok).toBe(true)
    expect((await as(bot, 'PATCH', `competitions/${id}`, { published: true, listed: true })).ok).toBe(true)
  })

  test('only one that’s listed, not published, and doesn’t share that from its main one', async () => {
    expect(await set(organiser, await mine({ listed: false }), 'night')).toBe(false)
    expect(await set(organiser, await mine({ published: true }), 'night')).toBe(false)
    const shares = await mine()
    await dbSet(`competitionLinks:sync/${shares}/visibility`, true)
    expect(await set(organiser, shares, 'night')).toBe(false)
  })

  test('publishing or unlisting it the old app’s way takes the time off', async () => {
    for (const change of [{ published: true }, { listed: false }]) {
      const id = await mine()
      expect(await set(organiser, id, 'night')).toBe(true)
      expect((await as(organiser, 'PATCH', `competitions/${id}`, change)).ok).toBe(true)
      await expect.poll(() => dbGet(`competitions/${id}/publishTime`), { timeout: 30_000 }).toBeNull()
    }
  })

  test('someone with its alerts on and no phone is emailed when it’s published, once', async () => {
    const id = await mine()
    const parent = await account(`${uid('ptime-parent')}@example.test`)
    await dbSet(`users:favorites/${parent.uid}/competitions/${id}`, true)
    await expect.poll(() => dbGet(`competitions:followers/${id}/${parent.uid}`), { timeout: 30_000 }).toBe(true)
    const heard = async () => Object.values((await dbGet<Record<string, Logged>>('notifications:log')) ?? {}).filter((m) => m.uid === parent.uid)
    await dbUpdate(`competitions/${id}`, { published: true })
    await expect.poll(async () => (await heard()).length, { timeout: 30_000 }).toBe(1)
    expect((await heard())[0]).toMatchObject({ kind: 'published', competitionId: id, email: true })
    await dbUpdate(`competitions/${id}`, { published: false })
    await dbUpdate(`competitions/${id}`, { published: true })
    await expect.poll(() => dbGet(`notifications:live/${id}/ready`), { timeout: 30_000 }).toBe(true)
    expect(await heard()).toHaveLength(1)
  })
})

test.describe('in the app', () => {
  // On the map, so the time is local where it's held whatever the device says.
  test.use({ timezoneId: 'America/Edmonton', locale: 'en-CA' })

  async function organise(page: Page, extra: Record<string, unknown> = {}) {
    const email = `${uid('ptime')}@example.test`
    const id = await competition(extra)
    await grantCompetition(await ensureUser(email), id)
    await signIn(page, email)
    await page.goto(`/competitions/${id}/manage`)
    return id
  }
  const row = (page: Page) => page.getByRole('button', { name: /^Published/ })
  const sheet = (page: Page) => page.locator('dialog[open]').filter({ hasText: 'When to publish' })

  test('pick a time, change it, and publish now instead', async ({ page }) => {
    const id = await organise(page)
    await expect(row(page)).toContainText('Pick a time to publish')
    await row(page).click()
    await expect(sheet(page).getByRole('radio', { name: 'Only when you turn it on' })).toBeChecked()
    await sheet(page).getByRole('radio', { name: /^The night before/ }).click()
    await expect(sheet(page)).toBeHidden()
    await expect(row(page)).toContainText(/Turns on .+ at 8/)
    expect(await dbGet(`competitions/${id}/publishTime`)).toBe('night')
    // Only the switch publishes.
    expect(await dbGet(`competitions/${id}/published`)).toBeNull()

    await row(page).click()
    await sheet(page).getByRole('radio', { name: /^At another time/ }).click()
    await sheet(page).getByLabel('Day and time').fill('2020-01-01T10:00')
    await sheet(page).getByRole('button', { name: 'Done' }).click()
    await expect(sheet(page).getByRole('alert')).toContainText('already gone by')
    await sheet(page).getByLabel('Day and time').fill(`${isoDay(18)}T18:30`)
    await sheet(page).getByRole('button', { name: 'Done' }).click()
    await expect(row(page)).toContainText(/6:30/)
    expect(await dbGet(`competitions/${id}/publishTime`)).toBe(`${isoDay(18)}T18:30`)

    await page.getByRole('switch', { name: 'Published' }).click()
    const ask = page.locator('dialog[open]').filter({ hasText: 'Publish this competition?' })
    await expect(ask).toContainText('Followers are notified once, right away.')
    await ask.getByRole('button', { name: 'Publish' }).click()
    await expect(page.getByRole('switch', { name: 'Published' })).toBeChecked()
    await expect(page.getByText('Turns on')).toHaveCount(0)
    await expect.poll(() => dbGet(`competitions/${id}/publishTime`)).toBeNull()
  })

  test('take the time off, and none is offered before it’s listed or once it’s over', async ({ page }) => {
    const id = await organise(page, { publishTime: 'morning' })
    await expect(row(page)).toContainText(/Turns on .+ at 7/)
    await row(page).click()
    await sheet(page).getByRole('radio', { name: 'Only when you turn it on' }).click()
    await expect(row(page)).toContainText('Pick a time to publish')
    expect(await dbGet(`competitions/${id}/publishTime`)).toBeNull()
    await page.getByRole('switch', { name: 'Listed' }).click()
    await expect(page.getByText('Pick a time to publish')).toHaveCount(0)
    await dbUpdate(`competitions/${id}`, { listed: true, date: isoDay(-3) })
    await expect(page.getByRole('switch', { name: 'Listed' })).toBeChecked()
    await expect(page.getByText('Pick a time to publish')).toHaveCount(0)
  })

  test('everyone sees when, and can get an alert', async ({ page }) => {
    const id = await competition({ publishTime: 'night' })
    const email = `${uid('ptime-parent')}@example.test`
    const parent = await ensureUser(email)
    await signIn(page, email)
    await page.goto(`/competitions/${id}/info`)
    await expect(page.getByText(/^Dancers and the schedule will be published .+ at 8 [ap]\.?m\.$/i)).toBeVisible()
    await page.goto(`/competitions/${id}/dancers`)
    await expect(page.getByText('Coming soon')).toBeVisible()
    await expect(page.getByText(/will be published .+ at 8 [ap]\.?m\.$/i)).toBeVisible()
    await page.getByRole('button', { name: 'Notify me' }).click()
    await expect(page.getByRole('button', { name: 'Notifications on' })).toBeVisible()
    await expect(page.getByText('You’ll get a notification as soon as they’re up.')).toBeVisible()
    expect(await dbGet(`users:favorites/${parent}/competitions/${id}`)).not.toBeNull()
  })

  test('with no time picked it says what it always has', async ({ page }) => {
    const id = await competition()
    await page.goto(`/competitions/${id}/dancers`)
    await expect(page.getByText('Not published yet')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Notify me' })).toBeVisible()
  })

  test('one that shares it from its main one says the main one’s time', async ({ page }) => {
    const main = await competition({ publishTime: 'night' })
    const other = await competition({ date: isoDay(22) })
    const link = uid('ptime-link')
    await dbSet(`competitionLinks/${link}`, { primary: main, competitions: { [main]: true, [other]: true } })
    await dbSet(`competitionLinks:sync/${other}/visibility`, true)
    const day = new Date(`${isoDay(19)}T12:00`).toLocaleDateString('en-CA', { month: 'long', day: 'numeric' })
    await page.goto(`/competitions/${other}/dancers`)
    await expect(page.getByText(new RegExp(`will be published .*${day} at 8`))).toBeVisible()
    await dbRemove(`competitionLinks/${link}`)
  })
})
