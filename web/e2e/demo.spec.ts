import { expect, test, type Page } from '@playwright/test'
import { dbGet, dbSet, ensureUser, grantSystemAdmin, signIn, uid } from './support/emulator'

// The demo competition (ADR 0022), at /demo: anyone with an account can run it,
// and none of it ever leaves the browser.

const NAME = 'Demo Championship'

// It's held near whoever's looking, by their time zone.
test.use({ timezoneId: 'America/Edmonton' })

/** They've read the welcome, so the strip is on every page. */
const welcomed = (page: Page) => page.addInitScript(() => localStorage.setItem('demo:welcomed', 'true'))

let email: string
let userId: string
test.beforeEach(async ({ page }, info) => {
  if (!info.tags.includes('@welcome')) await welcomed(page)
  email = `${uid('organiser')}@example.com`
  userId = await ensureUser(email)
  await signIn(page, email)
})

/** Everything the page sends to the database, functions or storage. */
function watchServer(page: Page, app = 'http://localhost:5273') {
  const sent: string[] = []
  const note = (what: string) => {
    if (/sandra|demo.championship/i.test(what)) sent.push(what.slice(0, 300))
  }
  page.on('websocket', (ws) => ws.on('framesent', ({ payload }) => note(String(payload))))
  page.on('request', (r) => {
    // (The page's own address, and the app's files, are the dev server's.)
    if (!r.url().startsWith(app)) note(`${r.url()} ${r.postData() ?? ''}`)
  })
  return sent
}

const note = (page: Page) => page.getByRole('note').filter({ hasText: 'Only you can see it.' })

/** Rename it, list and publish it, from Manage's front page and Details. */
async function changeIt(page: Page, name: string) {
  await page.goto('/demo')
  await expect(page).toHaveURL(/\/competitions\/demo-championship\/manage$/)
  await expect(page.getByRole('heading', { level: 1, name: NAME })).toBeVisible()
  await expect(note(page)).toBeVisible()
  for (const label of ['Listed', 'Published']) {
    const toggle = page.getByRole('switch', { name: label })
    await toggle.click()
    if (label === 'Published') {
      const ask = page.locator('dialog[open]')
      await expect(ask).toContainText('Demo only: On a real competition')
      await ask.getByRole('button', { name: 'Publish' }).click()
    }
    await expect(toggle).toBeChecked()
  }
  await expect(page.getByText('on a real competition, everyone can see everything.')).toBeVisible()
  await page.goto('/competitions/demo-championship/manage/details')
  const field = page.getByRole('textbox', { name: 'Name', exact: true })
  await field.fill(name)
  await field.press('Enter')
  await expect(field).toHaveValue(name)
}

test('change it, see it as everyone would, and start it again', async ({ page, baseURL }) => {
  const sent = watchServer(page, baseURL)
  const name = `Sandra ${uid('demo')}`
  await changeIt(page, name)

  // The public side shows the change, dancers and results included.
  await page.goto('/competitions/demo-championship/info')
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  await expect(note(page)).toBeVisible()
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex')
  await page.goto('/competitions/demo-championship/dancers')
  await expect(page.getByText('Orla Finch')).toBeVisible()
  await page.goto('/competitions/demo-championship/results')
  await expect(page.getByText('Primary').first()).toBeVisible()

  await note(page).getByRole('button', { name: 'Start again' }).click()
  await page.locator('dialog[open]').getByRole('button', { name: 'Start again' }).click()
  await page.goto('/demo')
  await expect(page.getByRole('heading', { level: 1, name: NAME })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Listed' })).not.toBeChecked()

  expect(sent).toEqual([])
})

test('listed and published, it’s still nowhere anyone else could see it', async ({ page, browser, baseURL }) => {
  const sent = watchServer(page, baseURL)
  const name = `Sandra ${uid('demo')}`
  await changeIt(page, name)
  await page.goto('/competitions/demo-championship/info')
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  // A session on the schedule is where On now asks, and an account could answer.
  await page.goto('/competitions/demo-championship/schedule')
  await expect(page.getByText('Morning').first()).toBeVisible()
  expect(sent).toEqual([])

  // Nothing of it in the database: not the competition, its profiles, index,
  // links, on-now lines, submissions or known competitions, nor the account.
  const all = JSON.stringify(await dbGet(''))
  const traces = [name, NAME, 'Orla Finch', 'Thistle Hall', 'demo-championship']
  expect(traces.filter((trace) => all.includes(trace))).toEqual([])
  expect(await dbGet(`users:permissions/${userId}`)).toBeNull()
  // All that's kept is when they opened it.
  expect(Object.keys((await dbGet(`users/${userId}`)) as object).sort()).toEqual(['demoAt', 'email'])

  // Nor in your own lists, or in search.
  await page.goto('/manage')
  await expect(page.getByRole('link', { name: 'Try the demo' })).toBeVisible()
  await expect(page.getByText(name)).toHaveCount(0)
  await page.goto('/search')
  await expect(page.getByText(name)).toHaveCount(0)
  await page.goto('/competitions')
  await expect(page.getByRole('main')).toBeVisible()
  await expect(page.getByText(name)).toHaveCount(0)

  // Another device has its own, as it began.
  const other = await (await browser.newContext()).newPage()
  await signIn(other, email)
  await other.goto('/demo')
  await expect(other.getByRole('heading', { level: 1, name: NAME })).toBeVisible()
  await other.context().close()
})

test('it’s named after you', async ({ page }) => {
  await dbSet(`users/${userId}/displayName`, 'Morag Tester')
  await page.goto('/demo')
  await expect(page.getByRole('heading', { level: 1, name: 'Morag’s Demo Championship' })).toBeVisible()
  await page.goto('/competitions/demo-championship/info')
  await expect(page.getByRole('heading', { level: 1, name: 'Morag’s Demo Championship' })).toBeVisible()
  await expect(page.getByText('Canmore, AB').first()).toBeVisible()
})

test('it needs an account, and carries on once signed in', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage()
  await welcomed(page)
  // Its public pages ask too.
  for (const path of ['/competitions/demo-championship/results', '/demo']) {
    await page.goto(path)
    await expect(page.getByText('Sign in to try the demo')).toBeVisible()
    await expect(page).toHaveURL(/\/competitions\/demo-championship\/manage$/)
    await expect(note(page)).toHaveCount(0)
  }
  await page.getByRole('main').getByRole('button', { name: 'Sign in' }).click()
  await page.locator('dialog[open]').getByRole('textbox', { name: 'Email address' }).fill(email)
  const password = page.locator('dialog[open] input[name=password]')
  await password.fill('password')
  await password.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: NAME })).toBeVisible()
  await expect(note(page)).toBeVisible()
  await page.context().close()
})

test('System admin › Users lists who’s opened it', async ({ page, browser }) => {
  await page.goto('/demo')
  await expect.poll(() => dbGet(`users/${userId}/demoAt`)).toBeGreaterThan(Date.now() - 60_000)
  const sys = `${uid('sys')}@example.com`
  await grantSystemAdmin(await ensureUser(sys))
  const admin = await (await browser.newContext()).newPage()
  await signIn(admin, sys)
  await admin.goto('/admin/users')
  await admin.getByRole('combobox', { name: 'Show' }).selectOption('Opened the demo')
  const list = admin.getByRole('main')
  const row = list.getByRole('link', { name: new RegExp(email) })
  await expect(row).toContainText('today')
  await expect(list.getByRole('link', { name: new RegExp(sys) })).toHaveCount(0)
  await row.click()
  await expect(admin.getByText('Last opened today')).toBeVisible()
  await admin.context().close()
})

test('undo works, and nothing offers what needs the server', async ({ page }) => {
  await page.goto('/demo')
  const listed = page.getByRole('switch', { name: 'Listed' })
  await listed.click()
  await expect(listed).toBeChecked()
  await page.getByRole('button', { name: 'Undo and redo' }).click()
  await page.getByRole('button', { name: /^Undo/ }).last().click()
  await expect(listed).not.toBeChecked()

  await page.goto('/competitions/demo-championship/manage/admins')
  await expect(page.getByText('The demo doesn’t send invites')).toBeVisible()
  await expect(page.getByRole('textbox')).toHaveCount(0)
  await page.goto('/competitions/demo-championship/manage/details')
  await expect(page.getByRole('textbox', { name: 'Venue name' })).toBeVisible()
  for (const gone of ['Delete competition', 'Add an organisation']) await expect(page.getByRole('button', { name: gone })).toHaveCount(0)
})

test('every section is a tap away', async ({ page }) => {
  await page.goto('/demo')
  await page.locator('a[href="/competitions/demo-championship/manage/dancers"]').first().click()
  await expect(page.getByText('Orla Finch').or(page.getByText('Lily Okafor')).first()).toBeVisible()
  await page.goto('/demo')
  await page.locator('a[href="/competitions/demo-championship/manage/schedule"]').first().click()
  await expect(page.getByText('Morning').first()).toBeVisible()
})

test('no one in it can be a favourite: that would be saved to a real account', async ({ page }) => {
  await page.goto('/competitions/demo-championship/dancers')
  await expect(page.getByText('Lily Okafor').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /favourite/i })).toHaveCount(0)
  await page.goto('/competitions/demo-championship/info')
  await page.getByRole('button', { name: /Catriona Bell/ }).click()
  await expect(page.getByRole('dialog').getByText('Calgary, AB')).toBeVisible()
  await expect(page.getByRole('button', { name: /favourite/i })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'See all their competitions' })).toHaveCount(0)
})

test('organisers find it where they already are', async ({ page }) => {
  for (const [path, link] of [
    ['/competitions/add', 'Look around a demo first'],
    ['/about', 'Try the demo'],
    ['/manage', 'Try the demo'],
  ]) {
    await page.goto(path)
    await page.getByRole('link', { name: link }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: NAME })).toBeVisible()
  }
})

test('the first time, a welcome says what to try and where to get help', { tag: '@welcome' }, async ({ page }) => {
  await page.goto('/demo')
  const welcome = page.getByRole('region', { name: 'Welcome to the demo' })
  await expect(welcome).toBeVisible()
  await expect(welcome.getByRole('button', { name: 'Help & feedback' })).toBeVisible()
  await expect(note(page)).toBeHidden()

  // It's only on the front page, and stays there until they've got it.
  await page.goto('/competitions/demo-championship/manage/details')
  await expect(note(page)).toBeVisible()
  await expect(welcome).toHaveCount(0)
  await page.goto('/demo')
  await welcome.getByRole('button', { name: 'Got it' }).click()
  await expect(welcome).toHaveCount(0)
  await expect(note(page)).toBeVisible()

  // Trying one of its three things puts it away too.
  await page.evaluate(() => localStorage.removeItem('demo:welcomed'))
  await page.goto('/demo')
  await welcome.getByRole('link', { name: 'Add a dancer' }).click()
  await expect(page).toHaveURL(/\/manage\/dancers$/)
  await page.goto('/demo')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(welcome).toHaveCount(0)

  // Then it's done with on this device, starting again included.
  await note(page).getByRole('button', { name: 'Start again' }).click()
  await page.locator('dialog[open]').getByRole('button', { name: 'Start again' }).click()
  await expect(page.getByText('Started again')).toBeVisible()
  await expect(welcome).toHaveCount(0)
  await page.reload()
  await expect(note(page)).toBeVisible()
  await expect(welcome).toHaveCount(0)
})
