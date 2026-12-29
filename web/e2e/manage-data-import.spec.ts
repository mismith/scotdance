import { expect, test, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { dbGet, dbSet } from './support/emulator'
import { removeCompetition } from './support/seed'
import { retry } from './support/retry'
import { collectErrors, expectDb, seedEmptyCompetition, signInOrganiser, toastUndo } from './support/manageData'

// Manage › Dancers › Import with real files (e2e/fixtures, made by
// make-import-fixtures.mjs): an Excel program, the same list a week later as a
// Windows CSV, a table needing a column chosen, a sheet for each day, pasted
// cells (some with no headings) and a bad file.

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))

type Dancer = { number: string; firstName?: string; lastName?: string; location?: string; groupId?: string; categoryId?: string }
type Group = { name?: string; categoryId?: string; _order?: number }

let comp: { id: string; name: string }
test.beforeEach(async ({ page }) => {
  comp = await retry(seedEmptyCompetition)
  await signInOrganiser(page, comp.id)
})
test.afterEach(async () => {
  await retry(() => removeCompetition(comp.id))
})

const data = (p: string) => `competitions:data/${comp.id}/${p}`
const importPage = () => `/competitions/${comp.id}/manage/dancers/import`
const column = (page: Page, name: string) => page.getByRole('combobox', { name: `${name} column` })

/** Every dancer as "number First Last [Category Age group] Location". */
async function dancersNow() {
  const [dancers, groups, cats] = await Promise.all([
    dbGet<Record<string, Dancer> | null>(data('dancers')),
    dbGet<Record<string, Group> | null>(data('groups')),
    dbGet<Record<string, { name: string }> | null>(data('categories')),
  ])
  return Object.values(dancers ?? {})
    .map((d) => {
      const g = groups?.[d.groupId ?? '']
      const c = cats?.[g?.categoryId ?? '']
      expect(d.categoryId ?? null).toBe(g?.categoryId ?? null)
      return `${d.number} ${d.firstName ?? ''} ${d.lastName ?? ''} [${`${c?.name ?? ''} ${g?.name ?? ''}`.trim()}] ${d.location ?? ''}`.trim()
    })
    .sort()
}

test('imports an Excel program, then the updated list, and re-importing changes nothing', async ({ page }) => {
  const errors = collectErrors(page)
  await page.goto(importPage())
  await page.locator('input[type=file]').setInputFiles(fixture('program.xlsx'))

  // The program sheet is picked over the notes.
  await expect(page.getByRole('combobox', { name: 'Sheet' })).toHaveValue('1')
  await expect(page.getByText('10 dancers in 4 age groups')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Premier Championship 12 & Over' })).toBeVisible()

  await page.getByRole('button', { name: 'Import 10 dancers' }).click()
  await expect(page).toHaveURL(`/competitions/${comp.id}/manage/dancers`)
  await expect(page.getByRole('status').getByText('Imported: 10 added')).toBeVisible()
  expect(await dancersNow()).toEqual([
    '101 Isla MacDonald [Primary] Calgary, AB',
    '102 Ava O’Neill [Primary] Edmonton, AB',
    '103 Seán Ó Briain [Primary] Glasgow',
    '201 Mia Reid [Beginner 7 & Under 9 Years] Ottawa, ON',
    '202 Ella Grant [Beginner 7 & Under 9 Years]',
    '203A Lucy Kerr [Beginner 7 & Under 9 Years] Halifax, NS',
    '301 Freya Ross [Premier 12 & Under 14 Years] Vancouver, BC',
    '301 Freya Ross [Premier Championship 12 & Over] Vancouver, BC',
    '302 Hannah Murray [Premier 12 & Under 14 Years] Calgary, AB',
    '401 Ruby Sinclair [Premier Championship 12 & Over] Calgary, AB',
  ])
  const groups = Object.values((await dbGet<Record<string, Group>>(data('groups'))) ?? {})
  expect(groups.map((g) => g._order).sort()).toEqual([0, 1, 2, 3])

  // The same file again: nothing to do.
  await page.goto(importPage())
  await page.locator('input[type=file]').setInputFiles(fixture('program.xlsx'))
  await expect(page.getByRole('button', { name: 'Nothing to change' })).toBeDisabled()

  // Ella (202) has a result, so removing her would leave a "?" there.
  const [ellaId, ella] = Object.entries((await dbGet<Record<string, Dancer>>(data('dancers')))!).find(([, d]) => d.number === '202')!
  await dbSet(data(`results/${ella.groupId}/some-dance`), [ellaId])

  // A week later, saved as a CSV by Excel on Windows.
  await page.getByRole('button', { name: 'Choose another' }).click()
  await page.locator('input[type=file]').setInputFiles(fixture('program-updated.csv'))
  // Hannah (302) in another age group is another entry, never a guessed move.
  await expect(page.getByText('Changed', { exact: true })).toHaveCount(1)
  await expect(page.getByText('Last name: MacDonald → MacDonald-Smith')).toBeVisible()
  await expect(page.getByText('Remove 2 dancers who aren’t in this file')).toBeVisible()
  await expect(page.getByText('202 Ella Grant, 302 Hannah Murray')).toBeVisible()
  await expect(page.getByText('1 of them has results entered. Those places would show as an unknown dancer (?).')).toBeVisible()
  await page.getByRole('checkbox', { name: /Remove 2 dancers/ }).check()
  await page.getByRole('button', { name: 'Import 3 dancers' }).click()
  await expect(page.getByRole('status').getByText('Imported: 2 added, 1 updated, 2 removed')).toBeVisible()
  const after = await dancersNow()
  expect(after).toContain('101 Isla MacDonald-Smith [Primary] Calgary, AB')
  expect(after).toContain('204 Grace Fraser [Beginner 7 & Under 9 Years] Red Deer, AB')
  expect(after).toContain('302 Hannah Murray [Premier 14 & Under 16 Years] Calgary, AB')
  expect(after).not.toContain('302 Hannah Murray [Premier 12 & Under 14 Years] Calgary, AB')
  expect(after.some((d) => d.startsWith('202 '))).toBe(false)
  expect(after).toHaveLength(10)

  // Undo the whole import from its toast.
  await toastUndo(page).click()
  await expect.poll(dancersNow).toContain('202 Ella Grant [Beginner 7 & Under 9 Years]')
  const undone = await dancersNow()
  expect(undone).toContain('101 Isla MacDonald [Primary] Calgary, AB')
  expect(undone.some((d) => d.startsWith('204 '))).toBe(false)
  expect(undone).toContain('302 Hannah Murray [Premier 12 & Under 14 Years] Calgary, AB')
  expect(errors).toEqual([])
})

test('a table under a title: choose the number column by hand', async ({ page }) => {
  await page.goto(importPage())
  await page.locator('input[type=file]').setInputFiles(fixture('table.xlsx'))
  await expect(column(page, 'Bib No.')).toHaveValue('')
  await expect(column(page, 'From')).toHaveValue('location')
  await expect(page.getByText('3 left out')).toBeVisible()
  await expect(page.getByText('Choose the column with the dancers’ numbers.')).toBeVisible()
  await column(page, 'Bib No.').selectOption({ label: 'Number' })
  await expect(page.getByText('3 left out')).toBeHidden()
  await expect(page.getByText('Choose the column with the dancers’ numbers.')).toBeHidden()
  await page.getByRole('button', { name: 'Import 3 dancers' }).click()
  await expect(page.getByRole('status').getByText('Imported: 3 added')).toBeVisible()
  expect(await dancersNow()).toEqual([
    '11 Eilidh Campbell [Novice 10 & Under 12 Years] Calgary, AB',
    '12 Morag Stewart [Novice 10 & Under 12 Years] Edmonton, AB',
    '21 Kirsty Mackenzie [Intermediate 12 Years & Over] Banff, AB',
  ])
})

test('a sheet for each day: importing one never offers to remove the other’s', async ({ page }) => {
  // The preview arrives moving, and a click part-way can miss the button.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const remove = page.getByRole('checkbox', { name: /^Remove/ })
  await page.goto(importPage())
  await page.locator('input[type=file]').setInputFiles(fixture('days.xlsx'))
  // Saturday, over the sheet that's only named like a program.
  await expect(page.getByRole('combobox', { name: 'Sheet' })).toHaveValue('1')
  await expect(page.getByText('3 dancers in 2 age groups')).toBeVisible()
  await page.getByRole('button', { name: 'Import 3 dancers' }).click()
  await expect(page.getByRole('status').getByText('Imported: 3 added')).toBeVisible()

  await page.goto(importPage())
  await page.locator('input[type=file]').setInputFiles(fixture('days.xlsx'))
  await page.getByRole('combobox', { name: 'Sheet' }).selectOption('Sunday')
  await expect(page.getByRole('button', { name: 'Import 2 dancers' })).toBeVisible()
  await expect(remove).toHaveCount(0)

  // Sunday's list on its own can't know, so it asks.
  await page.getByRole('button', { name: 'Choose another' }).click()
  await page.getByRole('button', { name: 'Paste' }).click()
  await page.getByRole('textbox').fill(['Premiership 11 Years\t\t\t', '201\tMia\tLee\tOttawa, ON', '202\tLucy\tKerr\tHalifax, NS'].join('\n'))
  await page.getByRole('button', { name: 'Use these cells' }).click()
  await expect(remove).toHaveAttribute('aria-checked', 'false')
  await expect(remove).toContainText('They’re all in age groups with nobody in this file. Is that another day’s list?')
  await expect(page.getByText('3 to remove')).toBeHidden()
  await remove.click()
  await expect(page.getByText('3 to remove')).toBeVisible()

  // Until the age groups are chosen everyone looks missing, so nobody can be removed.
  await page.getByRole('button', { name: 'Choose another' }).click()
  await page.getByRole('button', { name: 'Paste' }).click()
  await page.getByRole('textbox').fill('101\tIsla\tMacDonald\tChampionship 7 & Under 10 Years')
  await page.getByRole('button', { name: 'Use these cells' }).click()
  await expect(page.getByText('Choose the column with the dancers’ age groups.')).toBeVisible()
  await expect(remove).toHaveCount(0)
  await column(page, 'Column D').selectOption({ label: 'Age group' })
  await expect(remove).toContainText('Remove 2 dancers who aren’t in this file')
  await expect(remove).toContainText('1 of them is in an age group with nobody in this file.')
})

test('a list with no headings: choose the age groups by hand', async ({ page }) => {
  await page.goto(importPage())
  await page.getByRole('button', { name: 'Paste' }).click()
  await page.getByRole('textbox').fill(['101\tIsla\tMacDonald\tP10\t9 & Under 11 Years', '201\tMia\tLee\tP12\t11 & Under 13 Years'].join('\n'))
  await page.getByRole('button', { name: 'Use these cells' }).click()
  await expect(column(page, 'Column A')).toHaveValue('number')
  await expect(column(page, 'Column C')).toHaveValue('lastName')
  await expect(column(page, 'Column E')).toHaveValue('')
  await expect(page.getByText('Choose the column with the dancers’ age groups.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Nothing to change' })).toBeDisabled()
  await column(page, 'Column E').selectOption({ label: 'Age group' })
  await page.getByRole('button', { name: 'Import 2 dancers' }).click()
  await expect(page.getByRole('status').getByText('Imported: 2 added')).toBeVisible()
  expect(await dancersNow()).toEqual(['101 Isla MacDonald [9 & Under 11 Years]', '201 Mia Lee [11 & Under 13 Years]'])
})

test('pasted cells; rows sharing a number are one entry, rows that need fixing are left out', async ({ page }) => {
  await page.goto(importPage())
  await page.getByRole('button', { name: 'Paste' }).click()
  await page.getByRole('textbox').fill(
    ['Number\tFirst name\tLast name\tAge group', '7\tAva\tReid\tPremier 12 & Under 14', '7\tMia\tLee\tPremier 12 & Under 14', '8\t\t\tPremier 12 & Under 14', 'x9\tLucy\tKerr\tPremier 12 & Under 14', '10\tEilidh\tCampbell\tPremier 12 & Under 14'].join('\n'),
  )
  await page.getByRole('button', { name: 'Use these cells' }).click()
  await expect(page.getByText('Ava Reid & Mia Lee')).toBeVisible()
  await expect(page.getByText('2 left out')).toBeVisible()
  await expect(page.getByText('No name: it’ll be left out.')).toBeVisible()
  await expect(page.getByText('Number “x9” should be digits, like 101: it’ll be left out.')).toBeVisible()
  await page.getByRole('button', { name: 'Import 2 entries' }).click()
  await expect(page.getByRole('status').getByText('Imported: 2 added')).toBeVisible()
  const saved = Object.values((await dbGet<Record<string, Dancer & { team?: boolean; members?: object }>>(data('dancers'))) ?? {})
  expect(saved.find((d) => d.number === '7')).toMatchObject({ team: true })
  expect(Object.keys(saved.find((d) => d.number === '7')?.members ?? {})).toHaveLength(2)
  expect(await dancersNow()).toContain('10 Eilidh Campbell [Premier 12 & Under 14]')
})

test('whole names in one column are split, shown first and untickable; pairs are a duet', async ({ page }) => {
  await page.goto(importPage())
  await page.getByRole('button', { name: 'Paste' }).click()
  await page.getByRole('textbox').fill(
    ['Novice 10 & Under 12 Years\t\t\t', '501\tKirsty Mackenzie\t\tCalgary, AB', '502\tSmith, Mary Ann\t\tEdmonton', '503\tEilidh Campbell\t\t', '504\tLily Siecker & Grace Thompson\t\t'].join('\n'),
  )
  await page.getByRole('button', { name: 'Use these cells' }).click()
  const split = page.getByRole('checkbox', { name: /Split whole names into first and last name/ })
  await expect(split).toHaveAttribute('aria-checked', 'true')
  await expect(split).toContainText('“Kirsty Mackenzie” becomes first name “Kirsty”, last name “Mackenzie”')
  await page.getByRole('button', { name: 'Import 4 entries' }).click()
  await expect(page.getByRole('status').getByText('Imported: 4 added')).toBeVisible()
  const stored = Object.values((await dbGet<Record<string, Dancer & { team?: boolean; members?: Record<string, { firstName: string; lastName?: string }> }>>(data('dancers'))) ?? {}).sort((a, b) =>
    a.number.localeCompare(b.number),
  )
  expect(stored.slice(0, 3).map((d) => [d.firstName, d.lastName ?? null])).toEqual([
    ['Kirsty', 'Mackenzie'],
    ['Mary Ann', 'Smith'],
    ['Eilidh', 'Campbell'],
  ])
  expect(stored[3]).toMatchObject({ team: true })
  expect(Object.values(stored[3].members ?? {}).map((m) => `${m.firstName} ${m.lastName}`).sort()).toEqual(['Grace Thompson', 'Lily Siecker'])
})

test('unticked, whole names import as typed', async ({ page }) => {
  await page.goto(importPage())
  await page.getByRole('button', { name: 'Paste' }).click()
  await page.getByRole('textbox').fill(['Choreography\t\t\t', '601\tWalking on the Waves\t\tBC', '602\tCeltic Sails\t\tNS', '603\tSky Dancers\t\tAB'].join('\n'))
  await page.getByRole('button', { name: 'Use these cells' }).click()
  await page.getByRole('checkbox', { name: /Split whole names into first and last name/ }).click()
  await page.getByRole('button', { name: 'Import 3 dancers' }).click()
  await expect(page.getByRole('status').getByText('Imported: 3 added')).toBeVisible()
  const stored = Object.values((await dbGet<Record<string, Dancer>>(data('dancers'))) ?? {}).map((d) => [d.firstName, d.lastName ?? null])
  expect(stored.sort()).toEqual([
    ['Celtic Sails', null],
    ['Sky Dancers', null],
    ['Walking on the Waves', null],
  ])
})

test('a file that isn’t a spreadsheet says so', async ({ page }) => {
  await page.goto(importPage())
  await page.locator('input[type=file]').setInputFiles({ name: 'entries.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('not really a spreadsheet') })
  await expect(page.getByText('That file couldn’t be read. From Excel or Google Sheets, save it as .xlsx or CSV and try again.')).toBeVisible()
  await page.locator('input[type=file]').setInputFiles({ name: 'empty.csv', mimeType: 'text/csv', buffer: Buffer.from('hello,world\n') })
  await expect(page.getByText('No dancers found.')).toBeVisible({ timeout: 15000 })
})

test('the import page fits a phone', async ({ page }) => {
  await page.goto(importPage())
  await page.locator('input[type=file]').setInputFiles(fixture('program.xlsx'))
  await expect(page.getByRole('button', { name: 'Import 10 dancers' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await expectDb(data('dancers'), null)
})
