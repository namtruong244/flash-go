import { readFile } from 'node:fs/promises'
import { expect, test, type Locator } from '@playwright/test'

const jpg = () => readFile(new URL('../../public/assets/generated-11.jpg', import.meta.url))
const paste = async (field: Locator, item: string | number[]) =>
  field.evaluate((input, data) => {
    const clipboardData = new DataTransfer()
    if (typeof data === 'string') clipboardData.setData('text/plain', data)
    else
      clipboardData.items.add(new File([new Uint8Array(data)], 'clipboard.jpg', { type: 'image/jpeg' }))
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, item)

const imageContents = (element: Locator) =>
  element.evaluate(async (img: HTMLImageElement) => {
    await img.decode()
    const bytes = await (await fetch(img.src)).arrayBuffer()
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    return { width: img.naturalWidth, height: img.naturalHeight, digest: Array.from(digest) }
  })

test('show the full cropped image in the editor, Preview card and study', async ({
  page,
  context,
  request,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const create = await request.post('/v1/decks', {
    headers: { Authorization: 'Bearer dev' },
    data: { name: 'Crop parity ' + Date.now(), defaultNoteTypeId: 'basic', fsrsPresetId: 'everyday' },
  })
  expect(create.status()).toBe(201)
  const { deckId } = await create.json()
  await page.goto('/notes/new?type=basic&deck=' + deckId)
  const editor = page.locator('#note')
  await editor.getByLabel('Front *', { exact: true }).fill('bat')
  await editor.getByLabel('Back *', { exact: true }).fill('a wooden baseball bat')
  await editor.getByRole('button', { name: 'Add image', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Add image' })
  await expect(modal.getByRole('searchbox')).toHaveCount(0)
  await expect(modal.getByRole('textbox')).toHaveCount(1)
  let calls = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/v1/ai/image-prompt')) calls++
  })
  await modal.getByRole('button', { name: 'Copy prompt', exact: true }).click()
  await expect(modal.getByText('Demo prompt copied. Paste it in Gemini web.')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('a wooden baseball bat')
  await modal.getByRole('button', { name: 'Copy prompt', exact: true }).click()
  await expect(modal.getByText('Demo prompt copied. Paste it in Gemini web.')).toBeVisible()
  expect(calls).toBe(1)

  const imagePaste = modal.getByRole('textbox', { name: 'Paste image or direct image link' })
  await paste(imagePaste, 'https://gemini.google.com/share/example')
  await expect(modal.getByRole('alert')).toContainText('not a Gemini chat or share link')
  const directLink = 'https://lh3.googleusercontent.com/gg/crop-test'
  await page.route(directLink, async (route) => {
    expect(route.request().headers().authorization).toBeUndefined()
    expect(route.request().headers().cookie).toBeUndefined()
    return route.fulfill({
      body: await jpg(),
      contentType: 'image/jpeg',
      headers: { 'Access-Control-Allow-Origin': '*' },
    })
  })
  await paste(imagePaste, directLink)
  const original = modal.getByRole('img', { name: 'Original image' })
  const preview = modal.getByRole('img', { name: 'Exact cropped image for study' })
  await expect(preview).toBeVisible()
  const before = await imageContents(original)
  await modal.getByRole('slider', { name: 'Zoom' }).press('End')
  await modal.getByRole('slider', { name: 'Horizontal' }).press('End')
  await expect(preview).toBeVisible()
  const actualCrop = await imageContents(preview)
  expect(actualCrop.width).toBe(Math.round(before.width / 3.5))
  expect(actualCrop.height).toBe(Math.round(before.height / 3.5))
  await modal.getByRole('button', { name: 'Use image', exact: true }).click()
  await expect(modal).toHaveCount(0)
  const thumb = editor.locator('.media-content img')
  await expect(thumb).toHaveCSS('object-fit', 'contain')
  expect(await imageContents(thumb)).toEqual(actualCrop)
  const inline = page.locator('.layout-sides [data-field="image"] img').first()
  await expect(inline).toHaveCSS('object-fit', 'contain')
  expect(await imageContents(inline)).toEqual(actualCrop)
  await page.getByRole('button', { name: 'Preview both sides' }).click()
  const cardPreview = page.getByRole('dialog', { name: 'Preview card' })
  const previewImage = cardPreview.getByRole('img', { name: 'Image', exact: true })
  for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport)
    await expect(previewImage).toBeVisible()
    await expect(previewImage).toHaveCSS('object-fit', 'contain')
    expect(await imageContents(previewImage)).toEqual(actualCrop)
  }
  await cardPreview.getByRole('button', { name: 'Close', exact: true }).click()
  await page.setViewportSize({ width: 1440, height: 960 })
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/v1/notes') && r.request().method() === 'POST',
  )
  await editor.getByRole('button', { name: 'Save note', exact: true }).click()
  expect((await saved).ok()).toBe(true)
  await page.goto('/decks/' + deckId)
  await page.getByRole('button', { name: 'Start review', exact: true }).click()
  const study = page.getByRole('img', { name: 'Visual prompt' })
  await expect(study).toHaveCSS('object-fit', 'contain')
  expect(await imageContents(study)).toEqual(actualCrop)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(study).toHaveCSS('object-fit', 'contain')
  expect(await imageContents(study)).toEqual(actualCrop)
})

test('a quota error falls back without another API request; paste image bytes without a link', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/notes/new?type=basic')
  const editor = page.locator('#note')
  await editor.getByLabel('Front *', { exact: true }).fill('perch')
  await editor.getByLabel('Back *', { exact: true }).fill('to sit on a branch')
  let calls = 0
  await page.route('**/v1/ai/image-prompt', (route) => {
    calls++
    return route.fulfill({ status: 429, json: { code: 'ai_quota', message: 'Quota reached' } })
  })
  await editor.getByRole('button', { name: 'Add image', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Add image' })
  await modal.getByRole('button', { name: 'Copy prompt', exact: true }).click()
  await expect(modal.getByText(/Gemini quota reached. Local prompt copied/)).toBeVisible()
  await modal.getByRole('button', { name: 'Copy prompt', exact: true }).click()
  await expect(modal.getByText(/Gemini quota reached. Local prompt copied/)).toBeVisible()
  expect(calls).toBe(1)
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('to sit on a branch')
  await paste(
    modal.getByRole('textbox', { name: 'Paste image or direct image link' }),
    Array.from(await jpg()),
  )
  await expect(modal.getByRole('img', { name: 'Exact cropped image for study' })).toBeVisible()
  await expect(modal.getByRole('button', { name: 'Use image', exact: true })).toBeEnabled()
})
