import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

test('draft a prompt by word sense, reject chat links, and crop a returned image before attaching', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/notes/new?type=basic')
  const editor = page.locator('#note')
  await editor.getByLabel('Front *', { exact: true }).fill('bat')
  await editor.getByLabel('Back *', { exact: true }).fill('a nocturnal flying mammal')
  await editor.getByRole('button', { name: 'Find images', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Find an image' })
  await dialog.getByText('Gemini image workflow', { exact: true }).click()
  await expect(dialog.getByRole('textbox', { name: 'Image word' })).toHaveValue('bat')
  const meaning = dialog.getByRole('textbox', { name: 'Intended meaning' })
  await expect(meaning).toHaveValue('a nocturnal flying mammal')
  const draft = () => dialog.getByRole('button', { name: 'Draft with Gemini' }).click()
  const prompt = dialog.getByRole('textbox', { name: 'Prompt for Gemini' })
  await draft()
  await expect(prompt).toHaveValue(/nocturnal flying mammal/)
  await expect(dialog.getByText('Demo prompt: no Gemini request was sent.')).toBeVisible()
  await meaning.fill('a wooden baseball bat')
  await expect(prompt).toHaveCount(0)
  await dialog
    .getByRole('textbox', { name: 'Example sentence' })
    .fill('He swung the bat and hit the ball.')
  await draft()
  await expect(prompt).toHaveValue(
    /Suggested scene: Illustrate “bat” using this context: a wooden baseball bat/,
  )
  await expect(prompt).not.toHaveValue(/flying mammal/)
  await dialog.getByRole('button', { name: 'Copy prompt' }).click()
  await expect(dialog.getByText('Prompt copied. Paste it in Gemini web.')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('a wooden baseball bat')

  const paste = dialog.getByRole('textbox', { name: 'Paste Gemini image link or image' })
  const load = () => dialog.getByRole('button', { name: 'Load image link' }).click()
  let forbidden = false
  await page.route('https://gemini.google.com/share/**', async (route) => {
    forbidden = true
    await route.abort()
  })
  await paste.fill('https://gemini.google.com/share/example')
  await load()
  await expect(dialog.getByRole('alert')).toContainText('not a Gemini chat or share link')
  expect(forbidden).toBe(false)

  const source = 'https://lh3.googleusercontent.com/gg/flash-go-test'
  const jpg = await readFile(new URL('../../public/assets/generated-11.jpg', import.meta.url))
  await page.route(source, (route) => {
    expect(route.request().headers().authorization).toBeUndefined()
    expect(route.request().headers().cookie).toBeUndefined()
    return route.fulfill({
      body: jpg,
      contentType: 'image/jpeg',
      headers: { 'Access-Control-Allow-Origin': '*' },
    })
  })
  await paste.fill(source)
  await load()
  await expect(dialog.getByAltText('Imported Gemini image')).toBeVisible()
  await expect(dialog.getByText(/Image ready/)).toBeVisible()
  await dialog.getByText('Adjust crop', { exact: true }).click()
  await dialog.getByRole('slider', { name: 'Zoom' }).press('End')
  const attach = page.waitForResponse(
    (response) => response.url().includes('/v1/media/') && response.url().endsWith('/complete'),
  )
  await dialog.getByRole('button', { name: 'Use image', exact: true }).click()
  expect((await attach).ok()).toBe(true)
  await expect(dialog).toHaveCount(0)
})

test('local template and pasting actual image data do not need a Google key or a link', async ({
  page,
}) => {
  await page.goto('/notes/new?type=basic')
  const editor = page.locator('#note')
  await editor.getByLabel('Front *', { exact: true }).fill('perch')
  await editor.getByLabel('Back *', { exact: true }).fill('to sit on a branch')
  await editor.getByRole('button', { name: 'Find images', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Find an image' })
  await dialog.getByText('Gemini image workflow', { exact: true }).click()
  await dialog.getByRole('button', { name: 'Use local template' }).click()
  await expect(dialog.getByText('Prompt drafted locally. No API call.')).toBeVisible()
  const jpg = await readFile(new URL('../../public/assets/generated-11.jpg', import.meta.url))
  await dialog
    .getByRole('textbox', { name: 'Paste Gemini image link or image' })
    .evaluate((input, bytes) => {
      const clipboardData = new DataTransfer()
      clipboardData.items.add(new File([new Uint8Array(bytes)], 'clipboard.jpg', { type: 'image/jpeg' }))
      input.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
      )
    }, Array.from(jpg))
  await expect(dialog.getByAltText('Imported Gemini image')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Use image', exact: true })).toBeEnabled()
})
