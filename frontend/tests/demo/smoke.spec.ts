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
  await expect(page.getByRole('heading', { name: 'Your week', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Settings' }).click()
  await expect(page.getByRole('heading', { name: 'Study preferences', exact: true })).toBeVisible()
  expect(remote).toEqual([])
})

test('the demo notice preserves the desktop design origin and wraps on mobile', async ({ page }) => {
  await page.goto('/')
  const badge = page.getByText('Local demo · sample data · AI and media use fixtures')
  const header = page.locator('.container-app > .nav')
  await expect(badge).toBeVisible()
  await expect(header).toBeVisible()
  await expect
    .poll(async () => ({
      noticeBottom: Math.round(await badge.evaluate((node) => node.getBoundingClientRect().bottom)),
      headerTop: Math.round(await header.evaluate((node) => node.getBoundingClientRect().top)),
    }))
    .toEqual({ noticeBottom: 17, headerTop: 18 })

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(badge).toBeVisible()
  const webWidth = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(webWidth).toBeLessThanOrEqual(390)
  const [mobileBadge, mobileHeader] = await Promise.all([badge.boundingBox(), header.boundingBox()])
  expect(mobileBadge).not.toBeNull()
  expect(mobileHeader).not.toBeNull()
  expect(mobileBadge!.y + mobileBadge!.height).toBeLessThanOrEqual(mobileHeader!.y)
})
