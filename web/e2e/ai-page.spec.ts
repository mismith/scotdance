import { expect, test } from '@playwright/test'

// /ai tells everyone how ScotDance.app uses AI; connecting an assistant is for organisers, folded away until asked
// for. The AI app directories link to #help, so a link to a part of it opens it.

test('connecting an AI assistant is folded away until an organiser opens it', async ({ page }) => {
  await page.goto('/ai')
  await expect(page.getByRole('heading', { name: 'How ScotDance.app uses AI' })).toBeVisible()
  const fold = page.locator('#organisers-more')
  await expect(fold).toHaveAttribute('inert')
  await expect(fold).toHaveCSS('height', '0px')

  await page.getByRole('button', { name: 'See how it works' }).click()
  await expect(fold).not.toHaveAttribute('inert')
  await page.getByRole('button', { name: 'Copy', exact: true }).click()

  await page.getByRole('button', { name: 'Show less' }).click()
  await expect(fold).toHaveAttribute('inert')
  await expect(fold).toHaveCSS('height', '0px')
})

test('a link to the help part opens it', async ({ page }) => {
  await page.goto('/ai#help')
  await expect(page.getByRole('heading', { name: 'Help and privacy' })).toBeInViewport()
})
