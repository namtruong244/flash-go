import { expect, test } from '@playwright/test'

function gate() {
  let release: () => void = () => {}
  const waiting = new Promise<void>((resolve) => {
    release = resolve
  })
  return { release, waiting }
}

test('a pending note save keeps the draft, prevents duplicate writes and can recover after error', async ({
  page,
  request,
}) => {
  const response = await request.post('/v1/decks', {
    headers: { Authorization: 'Bearer dev' },
    data: { name: 'Pending save QA', defaultNoteTypeId: 'basic', fsrsPresetId: 'everyday' },
  })
  expect(response.ok()).toBeTruthy()
  const { deckId } = await response.json()
  const delay = gate()
  let posts = 0
  await page.route('**/v1/notes', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    posts++
    if (posts === 1) {
      await delay.waiting
      return route.fulfill({
        status: 503,
        json: { code: 'TEMPORARY', message: 'Saving is temporarily unavailable.' },
      })
    }
    return route.continue()
  })
  await page.goto('/notes/new?type=basic&deck=' + deckId)
  const form = page.locator('#note')
  const front = form.getByLabel('Front *', { exact: true })
  await front.fill('Pending notes hold their text')
  await form.getByLabel('Back *', { exact: true }).fill('Retried safely')
  const save = form.getByRole('button', { name: 'Save note', exact: true })
  const before = await save.boundingBox()
  try {
    await save.click()
    await expect(save).toHaveAttribute('aria-busy', 'true')
    await expect(save).toBeDisabled()
    await expect(save.locator('.action-spinner')).toBeVisible()
    expect((await save.boundingBox())?.width).toBe(before?.width)
    await form.evaluate((f: HTMLFormElement) => f.requestSubmit())
    expect(posts).toBe(1)
  } finally {
    delay.release()
  }
  await expect(
    page.getByRole('alert').filter({ hasText: 'Saving is temporarily unavailable.' }),
  ).toBeVisible()
  await expect(front).toHaveValue('Pending notes hold their text')
  await expect(save).not.toHaveAttribute('aria-busy', 'true')
  await expect(save).toBeEnabled()
  await save.click()
  await expect(page.getByText('Note saved.', { exact: false })).toBeVisible()
  expect(posts).toBe(2)
})

test('media search uses placeholders only while pending and respects reduced motion', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/notes/new?type=basic')
  const form = page.locator('#note')
  await form.getByLabel('Front *', { exact: true }).fill('perch')
  const delay = gate()
  await page.route('**/v1/media/search/audio?*', async (route) => {
    await delay.waiting
    return route.fulfill({ json: { results: [] } })
  })
  await form.getByRole('button', { name: 'Find audio' }).click()
  const pane = page.getByRole('region', { name: 'Find audio' })
  const search = pane.getByRole('button', { name: 'Search', exact: true })
  const placeholder = pane.locator('[data-assist-placeholder="audio"]')
  try {
    await search.click()
    await expect(search).toHaveAttribute('aria-busy', 'true')
    await expect(search.locator('.action-spinner')).toHaveCSS('animation-name', 'none')
    await expect(placeholder).toBeVisible()
    await expect(pane.getByText('Searching for audio…')).toHaveCount(1)
    await expect(pane.getByText(/No audio found for this exact text/)).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  } finally {
    delay.release()
  }
  await expect(placeholder).toHaveCount(0)
  await expect(pane.getByText(/No audio found for this exact text/)).toBeVisible()
  await expect(search).toBeEnabled()
})
