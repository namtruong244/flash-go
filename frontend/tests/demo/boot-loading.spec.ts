import { expect, test } from '@playwright/test'

test('the HTML already has a loading frame when the app script is still downloading', async ({
  page,
}) => {
  let resume: () => void = () => {}
  const download = new Promise<void>((resolve) => {
    resume = resolve
  })
  await page.route('**/src/main.tsx', async (route) => {
    await download
    return route.continue()
  })
  await page.goto('/', { waitUntil: 'commit' })
  try {
    await expect(page.getByRole('status').filter({ hasText: 'Starting Flash Go' })).toBeVisible()
    await expect(page.locator('#flash-go-boot .boot-sheet')).toBeVisible()
  } finally {
    resume()
  }
  await expect(page.locator('#flash-go-boot')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Flash Go home' })).toBeVisible()
})
