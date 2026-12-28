import { expect, test } from '@playwright/test'

// What's new, from About: every picture's headline and its line, in order.
// (Who Home offers it to is in parent-home.) No database needed. About has two
// ways in, the header's button and the footer's link: the tests use the first.
const PICTURES = [
  ['Your dancers', 'Dancer profiles', /Every placing/],
  ['Your dancers', 'Colours and tartans', /Pick a colour or tartan/],
  ['Your dancers', 'Stars on the schedule', /points you to the platform/],
  ['On the day', 'Push notifications', /Know when your dancers place/],
  ['On the day', 'On now', /when people at the competition say so/],
  ['The Highland season', 'Judges’ sheets', /how each judge placed/],
  ['The Highland season', 'Trophies and teams', /duets, trios, and groups/],
  ['The Highland season', 'Map and calendar', /on a map or a calendar/],
  ['For organisers', 'Schedule builder', /onto platforms/],
  ['For organisers', 'Printed program', /platform sheets/],
  ['For organisers', 'ScotDance Toolkit', /Splits makes age groups/],
  ['That’s everything', 'Where to next\\?', /again any time from About/],
] as const

test('What’s new steps through every picture, and back', async ({ page }) => {
  await page.goto('/about')
  await page.getByRole('button', { name: /What’s new/ }).first().click()
  const reel = page.getByRole('dialog', { name: 'What’s new' })
  await reel.getByRole('button', { name: 'Pause' }).click()

  // The headline and line showing; the others wait, hidden from everyone.
  const showing = (text: string | RegExp) => reel.locator('p:not([aria-hidden])').filter({ hasText: text })
  for (const [i, [eyebrow, headline, line]] of PICTURES.entries()) {
    await expect(showing(new RegExp(`^\\s*${headline}\\s*$`))).toBeVisible()
    await expect(showing(line)).toBeVisible()
    await expect(reel.getByText(eyebrow, { exact: true })).toBeVisible()
    if (i < PICTURES.length - 1) await reel.getByRole('button', { name: 'Next' }).first().click({ position: { x: 60, y: 200 } })
  }
  await reel.getByRole('button', { name: 'Back' }).click({ position: { x: 20, y: 200 } })
  await expect(showing(/^\s*ScotDance Toolkit\s*$/)).toBeVisible()
  await reel.getByRole('button', { name: 'Next' }).last().click()
  await reel.getByRole('button', { name: 'Done' }).click()
  await expect(reel).toBeHidden()
})

for (const [label, path] of [['See your dancers', /\/dancers$/], ['Practise on a demo', /demo-championship/]] as const)
  test(`What’s new ends with a way on: ${label}`, async ({ page }) => {
    await page.goto('/about')
    await page.getByRole('button', { name: /What’s new/ }).first().click()
    const reel = page.getByRole('dialog', { name: 'What’s new' })
    for (let i = 0; i < 4; i++) await reel.getByRole('button', { name: 'Next' }).last().click()
    await reel.getByRole('link', { name: label }).click()
    await expect(page).toHaveURL(path)
    await expect(reel).toBeHidden()
  })
