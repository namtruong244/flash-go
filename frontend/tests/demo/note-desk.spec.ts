import { expect, test } from '@playwright/test'

// Native inputs and browser focus are part of the workflow. Use the seeded
// loopback app, not a screenshot-only fixture or a provider-backed account.
test('i16XG → H6brFz: choose a type, protect the draft and retain the deck', async ({ page }) => {
  await page.goto('/notes')
  const btn = (name: string) => page.getByRole('button', { name, exact: true })
  const filter = page.getByRole('combobox', { name: 'Filter by deck' })
  await filter.selectOption({ label: 'English in Motion' })
  await expect(page.locator('.note-list tbody tr')).toHaveCount(6)
  const selected = await filter.inputValue()
  await btn('Add note').click()
  await expect(page.getByRole('heading', { name: 'Choose a note type' })).toBeVisible()
  const cards = page.locator('.type-card')
  await expect(cards.nth(5)).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const spread = await cards.evaluateAll((nodes) =>
    nodes.slice(0, 6).map((n) => {
      const { width, height, x, y } = n.getBoundingClientRect()
      return { width, height, x, y }
    }),
  )
  expect(spread[0].width).toBeCloseTo(638, 0)
  expect(spread[0].height).toBeCloseTo(190, 0)
  expect(spread[1].x - spread[0].x).toBeCloseTo(658, 0)
  expect(spread[2].y - spread[0].y).toBeCloseTo(211, 0)
  await btn('Basic').press('Enter')
  const draft = page.locator('#note')
  const front = draft.getByLabel('Front *', { exact: true })
  await expect(draft.getByLabel('Deck', { exact: true })).toHaveValue(selected)
  await expect(btn('Save note')).toHaveCount(1)
  await front.fill('draft data')
  await page.getByRole('link', { name: 'Decks', exact: true }).click()
  await btn('Keep editing').click()
  await expect(front).toHaveValue('draft data')
  await page.getByRole('combobox', { name: 'Add block to frontBlocks' }).selectOption('audio')
  await expect(btn('Save note')).toBeDisabled()
  await btn('Reset template').click()
  await expect(btn('Save note')).toBeEnabled()
  await expect(front).toHaveValue('draft data')
  await btn('Basic').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Type Answer' }).click()
  await btn('Keep editing').click()
  await page.keyboard.press('Escape')
  await expect(front).toHaveValue('draft data')
  await btn('Cancel').click()
  await btn('Keep editing').click()
  await expect(front).toHaveValue('draft data')
  await btn('Basic').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Type Answer' }).click()
  await btn('Discard changes').click()
  await expect(front).toHaveValue('')
  await expect(draft.getByLabel('Deck', { exact: true })).toHaveValue(selected)
  await expect(page.locator('.draft-side').getByLabel('Test typing')).toBeVisible()
  for (const width of [1440, 1081, 768, 390]) {
    await page.setViewportSize({ width, height: 960 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
})
test('g07Bz: kanji answer and distractors appear on the live layout, not the solution', async ({
  page,
}) => {
  await page.goto('/notes/new?type=kanji_builder')
  const form = page.locator('#note')
  await form.getByLabel('Word *', { exact: true }).fill('自転車')
  await form.getByLabel('Distractor kanji').fill('目動伝輪電')
  const sides = page.locator('.draft-side')
  await expect(sides.first().locator('.kanji-sample b')).toHaveCount(8)
  await expect(sides.last().locator('.kanji-sample b')).toHaveCount(3)
  await expect(sides.last()).not.toContainText('伝')
  await expect(page.locator('.authoring')).toHaveCSS('min-height', '676px')
})
