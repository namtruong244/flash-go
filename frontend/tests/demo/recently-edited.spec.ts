import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

test('Recently edited shows the saved note image, including replacement and removal', async ({
  page,
  request,
}) => {
  const name = 'Recent image updates ' + Date.now()
  const headers = { Authorization: 'Bearer dev' }
  const deck = await request.post('/v1/decks', {
    headers,
    data: { name, defaultNoteTypeId: 'basic', fsrsPresetId: 'everyday' },
  })
  expect(deck.status()).toBe(201)
  const { deckId } = await deck.json()
  const deckPath = '/decks/' + deckId
  const editor = page.locator('#note')
  const recent = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Recently edited', exact: true }),
  })

  async function replaceImage(asset: number) {
    await editor.getByLabel('Image', { exact: true }).setInputFiles({
      name: 'thumbnail-' + asset + '.jpg',
      mimeType: 'image/jpeg',
      buffer: await readFile(
        new URL('../../public/assets/generated-' + asset + '.jpg', import.meta.url),
      ),
    })
    const image = editor.locator('.media-content img')
    await expect(editor.getByText('thumbnail-' + asset + '.jpg', { exact: true })).toBeVisible()
    await expect(image).toBeVisible()
    return image.evaluate((img: HTMLImageElement) => img.src)
  }

  async function save(method: string) {
    const saving = page.waitForResponse(
      (r) => new URL(r.url()).pathname.startsWith('/v1/notes') && r.request().method() === method,
    )
    await editor.getByRole('button', { name: 'Save note', exact: true }).click()
    const response = await saving
    expect(response.ok()).toBe(true)
    await expect(page.getByRole('region', { name: 'Note library' })).toBeVisible()
    return response.json()
  }

  async function revisitDeck() {
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Decks' }).click()
    await page.getByRole('link', { name, exact: true }).click()
    await expect(recent).toBeVisible()
  }

  await page.goto('/notes/new?type=basic&deck=' + deckId)
  await editor.getByLabel('Front *', { exact: true }).fill('come across')
  await editor.getByLabel('Back *', { exact: true }).fill('find by chance')
  const original = await replaceImage(1)
  const { noteId } = await save('POST')
  expect(
    (
      await request.post('/v1/notes', {
        headers,
        data: { deckId, noteTypeId: 'basic', fields: { front: 'plain word', back: 'no picture' } },
      })
    ).status(),
  ).toBe(201)

  await page.goto(deckPath)
  const link = recent.getByRole('link', { name: /come across/ })
  await expect(link.locator('img')).toHaveJSProperty('src', original)
  await expect(recent.getByRole('link').first()).toContainText('plain word')
  await link.click()

  const replacement = await replaceImage(11)
  expect(replacement).not.toBe(original)
  await editor.getByLabel('Back *', { exact: true }).fill('encounter unexpectedly')
  await save('PUT')
  await revisitDeck()
  await expect(recent.getByRole('link').first()).toContainText('come across')
  await expect(link).toContainText('encounter unexpectedly')
  await expect(link.locator('img')).toHaveJSProperty('src', replacement)
  expect(
    await link.locator('img').evaluate(async (img: HTMLImageElement) => {
      await img.decode()
      return img.naturalWidth
    }),
  ).toBeGreaterThan(0)

  await link.click()
  await editor.getByRole('button', { name: 'Remove Image', exact: true }).click()
  await save('PUT')
  await revisitDeck()
  await expect(link).toHaveAttribute('href', new RegExp('/notes/' + noteId + '$'))
  await expect(link.locator('img')).toHaveCount(0)
})
