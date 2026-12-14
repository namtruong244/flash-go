import { expect, test } from '@playwright/test'

test('Flash Go uses the new brand on the page, browser tab and home screen', async ({
  page,
  request,
}) => {
  await page.goto('/')
  const logo = page.getByRole('link', { name: 'Flash Go home' }).locator('img')
  await expect(logo).toBeVisible()
  await expect(logo).toHaveAttribute('src', /\/icons\/flash-go-brand-126\.png$/)
  await expect.poll(() => logo.evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBe(126)
  await expect(logo).toHaveAttribute('alt', '')

  const branding = await page.evaluate(() => ({
    icons: [
      ...document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="apple-touch-icon"]'),
    ].map((l) => ({ url: l.href, sizes: l.sizes.value, rel: l.rel })),
    manifest: document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.href,
  }))
  expect(branding.icons.map((i) => i.sizes)).toEqual(['', '16x16', '32x32', '48x48', '96x96', '180x180'])
  expect(branding.icons.find((i) => i.rel === 'apple-touch-icon')?.url).toMatch(
    /\/icons\/apple-touch-icon\.png$/,
  )
  expect(branding.manifest).toMatch(/\/site\.webmanifest$/)
  const manifestURL = branding.manifest!
  const response = await request.get(manifestURL)
  expect(response.ok()).toBeTruthy()
  const manifest: {
    id: string
    scope: string
    start_url: string
    name: string
    icons: { src: string; sizes: string; purpose: string }[]
  } = await response.json()
  expect(manifest).toMatchObject({ id: './', scope: './', start_url: './', name: 'Flash Go' })
  expect(manifest.icons.map((i) => i.purpose + ':' + i.sizes)).toEqual([
    'any:192x192',
    'any:512x512',
    'maskable:192x192',
    'maskable:512x512',
  ])
  const files = [
    ...branding.icons,
    ...manifest.icons.map((i) => ({ url: new URL(i.src, manifestURL).href, sizes: i.sizes })),
  ]
  // Decode the actual PNGs in the browser so missing images or an HTML fallback
  // cannot pass by returning HTTP 200.
  for (const icon of files.filter((i) => i.sizes)) {
    const dimensions = await page.evaluate(async (url) => {
      const img = new Image()
      img.src = url
      await img.decode()
      return img.naturalWidth + 'x' + img.naturalHeight
    }, icon.url)
    expect(dimensions, icon.url).toBe(icon.sizes)
  }
  const ico = await request.get(branding.icons[0].url)
  expect(ico.ok()).toBeTruthy()
  const icoBytes = await ico.body()
  expect(icoBytes.readUInt32LE(0)).toBe(0x00010000)
  const icoSizes = new Set(
    Array.from({ length: icoBytes.readUInt16LE(4) }, (_, i) => {
      const entry = 6 + 16 * i
      return icoBytes[entry] + 'x' + icoBytes[entry + 1]
    }),
  )
  expect(icoSizes).toEqual(new Set(['16x16', '32x32', '48x48']))

  if (process.env.FLASH_GO_BRAND_AUDIT) {
    await page.screenshot({ path: process.env.FLASH_GO_BRAND_AUDIT, animations: 'disabled' })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(logo).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})
