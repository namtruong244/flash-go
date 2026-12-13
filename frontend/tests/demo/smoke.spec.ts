import { expect, test } from '@playwright/test'

test('fresh local demo opens with sample cards and no login or external requests', async ({ page }) => {
  const remote: string[] = []
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).hostname !== '127.0.0.1') remote.push(r.url())
  })
  await page.goto('/')
  await expect(page.getByText('Local demo · sample data · AI and media use fixtures')).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0)
  await expect(
    page
      .getByRole('main')
      .getByText(/Everyday Japanese|English in Motion/)
      .first(),
  ).toBeVisible()
  await page.getByRole('link', { name: 'Decks', exact: true }).click()
  await expect(
    page.getByRole('main').getByText('English in Motion', { exact: true }).first(),
  ).toBeVisible()
  await page.getByRole('link', { name: 'Progress' }).click()
  await expect(page.getByRole('heading', { name: 'Progress', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Settings' }).click()
  await expect(page.getByRole('heading', { name: 'Study preferences', exact: true })).toBeVisible()
  expect(remote).toEqual([])
})
