import { expect, test } from '@playwright/test'

test('08: open a dated entry and follow the real card timeline and preset', async ({ page }) => {
  await page.goto('/progress/history')
  const log = page.locator('.review-log')
  await expect(log.getByRole('columnheader', { name: 'Next review' })).toBeVisible()
  const row = log.locator('tbody tr').first()
  await expect(row.locator('time')).toHaveCount(2)
  const due = await row.locator('time').last().getAttribute('datetime')
  expect(Date.parse(due!)).toBeGreaterThan(0)
  for (const width of [390, 768, 1081, 1440]) {
    await page.setViewportSize({ width, height: 960 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
  await row.getByRole('link').click()
  await expect(page.getByRole('heading', { name: 'Review timeline' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Review spacing by date' })).toBeVisible()
  await expect(page.locator('.axis .recent')).toHaveCount(1)
  await expect(page.getByText(/desired retention/)).toBeVisible()
  await page.getByRole('link', { name: /Scheduling settings/ }).click()
  await expect(page.getByRole('slider', { name: 'Desired retention' })).toBeVisible()
})

test('08: calendar forecast begins tomorrow, with a selectable horizon', async ({ page }) => {
  await page.goto('/progress/upcoming')
  const bars = page.locator('.forecast .chart > div')
  await expect(bars).toHaveCount(14)
  await expect(bars.first().locator('small')).toHaveText(/^[A-Za-z]{3} \d{1,2}$/)
  await page.getByRole('combobox', { name: 'Forecast range' }).selectOption('7')
  await expect(bars).toHaveCount(7)
})

test('09: compact preset dialog, reference shortcuts and account disclosure', async ({ page }) => {
  await page.goto('/settings/scheduling')
  await page.getByRole('button', { name: 'New preset' }).click()
  const dialog = page.getByRole('dialog', { name: 'New preset' })
  await expect(dialog.getByLabel('Preset name')).toBeVisible()
  await expect(dialog.getByLabel('Apply to')).toBeVisible()
  await expect(dialog.getByRole('slider')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('button', { name: 'New preset' })).toBeFocused()
  await page.getByRole('link', { name: 'Keyboard shortcuts' }).click()
  await expect(page.locator('.shortcut-list kbd')).toHaveCount(7)
  await page.getByRole('link', { name: 'Account' }).click()
  await expect(page.getByRole('button', { name: 'Download account backup' })).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Sign out on other devices' })).toBeInViewport()
  await page.locator('summary', { hasText: 'AI assist' }).click()
  await expect(page.getByLabel('Gemini API key')).toHaveAttribute('type', 'password')
})
