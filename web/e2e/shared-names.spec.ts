import { expect, test } from '@playwright/test'
import { dbGet, dbRemove, dbSet, dbUpdate, ensureUser, grantSystemAdmin, signIn, uid } from './support/emulator'

// Two dancers who share a name start out on one profile (ADR 0021). Someone
// following one marks a competition that was the other; nothing changes until
// a system admin sorts out who's who.

const RIVALS = {
  west: ['Ava', 'Skye', 'Mairi'],
  east: ['Orla', 'Isobel', 'Catriona'],
}

test('“Not my …” goes to System admin, which splits the profile once it’s approved', async ({ page, browser }) => {
  test.setTimeout(240_000)
  const tag = uid('nm').split('-').at(-1)!.replace(/\d/g, 'x')
  const last = `Fraser${tag}`
  const comps = (['west', 'east'] as const).flatMap((side) => [1, 2, 3].map((n) => ({ id: uid(side), side, n })))
  const sys = `${uid('sys')}@example.test`
  const parent = `${uid('parent')}@example.test`
  const sysId = await ensureUser(sys)
  await grantSystemAdmin(sysId)
  const parentId = await ensureUser(parent)
  const pointer = (c: { id: string }) => dbGet<string | null>(`competitions:data/${c.id}/dancers/x/dancerId`)
  try {
    for (const { id, side, n } of comps) {
      const name = `${side === 'west' ? 'Prairie' : 'Harbour'} Games ${n} ${tag}`
      await dbSet(`competitions/${id}`, { name, date: `202${n + 2}-0${side === 'west' ? 5 : 6}-10`, location: side === 'west' ? 'Calgary, AB' : 'Halifax, NS', published: true, listed: true })
      await dbSet(`competitions:data/${id}`, {
        categories: { c: { name: 'Premier' } },
        groups: { g: { name: '12 & Over', categoryId: 'c' } },
        dancers: {
          x: { firstName: 'Isla', lastName: last, number: '10', groupId: 'g', location: side === 'west' ? 'Calgary' : 'Halifax' },
          ...Object.fromEntries(RIVALS[side].map((f, i) => [`r${i}`, { firstName: f, lastName: `${side}${tag}`, number: String(20 + i), groupId: 'g' }])),
        },
      })
    }
    await expect.poll(async () => (await Promise.all(comps.map(pointer))).every(Boolean), { timeout: 60_000 }).toBe(true)
    const dancerId = (await pointer(comps[0]))!
    await expect.poll(() => dbGet(`dancers/${dancerId}/appearanceCount`), { timeout: 30_000 }).toBe(6)

    // Someone following the one in the west.
    await signIn(page, parent)
    await page.goto(`/dancers/${dancerId}`)
    await page.getByRole('button', { name: 'Not my Isla' }).click()
    const sheet = page.locator('dialog[open]')
    await expect(sheet.getByRole('button', { name: 'Send' })).toBeDisabled()
    await sheet.getByRole('checkbox', { name: new RegExp(`Harbour Games 2 ${tag}`) }).click()
    await sheet.getByRole('button', { name: 'Send' }).click()
    await expect(page.getByText('Sent. The profile changes once it’s been checked.')).toBeVisible()
    expect(Object.keys(await dbGet<object>(`dancers:mixups/${dancerId}/${parentId}`))).toEqual([comps[4].id])
    expect(await dbGet(`dancers/${dancerId}/appearanceCount`)).toBe(6)

    // You.
    const admin = await browser.newPage()
    await signIn(admin, sys)
    await admin.goto('/admin/shared-names')
    await admin.getByRole('link', { name: new RegExp(`Isla ${last}`) }).click()
    const first = admin.getByRole('region', { name: 'Isla 1' })
    const second = admin.getByRole('region', { name: 'Isla 2' })
    // (The emulator may still be working through the seed.)
    await expect(first.getByRole('listitem')).toHaveCount(3, { timeout: 45_000 })
    await expect(second.getByRole('listitem')).toHaveCount(3)
    await expect(first.getByText(/Calgary · 3 competitions · Keeps this profile/)).toBeVisible()
    await expect(second.getByText('Marked “Not my Isla”')).toHaveCount(1)
    // One moved across, and back.
    await first.getByRole('button', { name: `Move Prairie Games 1 ${tag} to Isla 2` }).click()
    await expect(second.getByRole('listitem')).toHaveCount(4)
    await second.getByRole('button', { name: `Move Prairie Games 1 ${tag} to Isla 1` }).click()
    await admin.getByRole('button', { name: 'Split', exact: true }).click()
    await expect(admin.getByText(`Isla ${last} is two dancers now`)).toBeVisible({ timeout: 60_000 })
    await admin.close()

    const [west, , , east] = await Promise.all(comps.map(pointer))
    expect(west).toBe(dancerId)
    expect(east).not.toBe(dancerId)
    expect(await Promise.all(comps.map(pointer))).toEqual([west, west, west, east, east, east])
    expect(await dbGet(`dancers:mixups/${dancerId}`)).toBeNull()

    // Each has their own page.
    await page.goto(`/dancers/${east}`)
    await expect(page.getByText(/Halifax · 3 competitions/)).toBeVisible()
  } finally {
    const people = Object.keys((await dbGet<Record<string, unknown>>(`dancers:split/isla ${last.toLowerCase()}/people`)) ?? {})
    await dbUpdate('', Object.fromEntries(comps.flatMap(({ id }) => [[`competitions/${id}`, null], [`competitions:data/${id}`, null]])))
    await dbRemove(`dancers:split/isla ${last.toLowerCase()}`)
    for (const id of people) await dbRemove(`dancers:mixups/${id}`)
    await dbRemove(`users:permissions/${sysId}`)
  }
})
