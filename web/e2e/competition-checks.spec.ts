import { expect, test } from '@playwright/test'
import { dbGet, dbRemove, ensureUser, signIn, uid } from './support/emulator'
import { seedEmptyCompetition, signInOrganiser } from './support/manageData'

// The competition check emails (functions/src/healthChecks.ts, ADR 0023):
// where their links land. Settings has a switch for them, for the people who
// run a competition, and "Delete it from Details" lands on Delete.

const checks = (page: import('@playwright/test').Page) => page.getByRole('switch', { name: 'Competition checks' })

test('an organiser can switch the emails off, and on again', async ({ page }) => {
  const { id } = await seedEmptyCompetition()
  try {
    const organiser = await signInOrganiser(page, id)
    await page.goto('/settings?checks')
    await expect(checks(page)).toBeChecked()
    await checks(page).click()
    await expect.poll(() => dbGet(`users/${organiser}/emails/checks`)).toBe(false)
    await page.reload()
    await expect(checks(page)).not.toBeChecked()
    await checks(page).click()
    await expect.poll(() => dbGet(`users/${organiser}/emails/checks`)).toBe(true)
  } finally {
    await dbRemove(`competitions/${id}`)
  }
})

test('nobody else is shown it, but the email’s link asks them to sign in', async ({ page }) => {
  await page.goto('/settings?checks')
  await checks(page).click()
  await expect(page.locator('dialog[open]').getByRole('textbox', { name: 'Email address' })).toBeVisible()
  const email = `${uid('parent')}@example.test`
  await ensureUser(email)
  await signIn(page, email)
  await page.goto('/settings')
  await expect(page.getByRole('heading', { name: 'Display' })).toBeVisible()
  await expect(checks(page)).toHaveCount(0)
})

test('the delete link lands on Delete this competition', async ({ page }) => {
  const { id } = await seedEmptyCompetition()
  try {
    await signInOrganiser(page, id)
    await page.goto(`/competitions/${id}/manage/details#delete`)
    await expect(page.getByRole('button', { name: 'Delete competition' })).toBeInViewport()
  } finally {
    await dbRemove(`competitions/${id}`)
  }
})
