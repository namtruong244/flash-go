import { expect, test, type Locator } from '@playwright/test'

// Pencil references are 1440 × 960. Measure panels, not absolute offsets:
// the local demo intentionally labels itself and the library is mutable.
async function panel(node: Locator, width: number, height: number) {
  await expect(node).toBeVisible()
  await node.evaluate(() => document.fonts.ready)
  // Visibility precedes the end of the scale entrance. Check the final box.
  await expect(async () => {
    const rect = await node.boundingBox()
    expect(rect?.width).toBe(width)
    expect(Math.abs((rect?.height ?? 0) - height)).toBeLessThanOrEqual(2)
  }).toPass({ timeout: 5000 })
}

test('X2HE1, g5Cavf, QjePp: import keeps quoted line breaks in a single row, then resets', async ({
  page,
}) => {
  await page.goto('/decks')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const modal = page.getByRole('dialog')
  await button('Create deck').click()
  await panel(modal, 600, 590)
  await expect(modal.getByLabel('Scheduling preset')).toBeVisible()
  await button('Cancel').click()
  await expect(button('Create deck')).toBeFocused()
  await button('Import').click()
  const file = modal.getByLabel('CSV or TSV with column headings')
  await file.setInputFiles({
    name: 'journey.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'Front,Back,Tags\r\n"north\r\nbound",direction,travel\r\n\r\nsouth,direction,travel\r\n',
    ),
  })
  await expect(modal).toContainText('2 rows')
  await panel(modal, 600, 616)
  // Choose a specific seeded destination independently of sort order.
  await modal.getByLabel('Destination').selectOption({ label: 'English in Motion' })
  await button('Map columns').click()
  await expect(modal.getByLabel('Map Front')).toHaveValue('front')
  await panel(modal, 710, 660)
  for (const width of [768, 390]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await modal.evaluate((d) => d.scrollWidth - d.clientWidth)).toBe(0)
  }
  await button('Change file').click()
  await expect(file).toHaveValue('')
  await expect(modal.getByText('2 rows', { exact: false })).toHaveCount(0)
  await expect(button('Map columns')).toBeDisabled()
})

test('h3wAs, rB3R9, xLdoI, rD6U9: deck controls follow the selected deck and preserve keyboard focus', async ({
  page,
}) => {
  await page.goto('/decks')
  await page.getByRole('link', { name: 'Open deck: English in Motion', exact: true }).click()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const modal = page.getByRole('dialog')
  await panel(page.locator('.deck-hero'), 1296, 313)
  await button('Deck options').click()
  const id = new URL(page.url()).pathname.split('/').at(-1)
  await expect(modal.getByRole('link', { name: /FSRS settings/ })).toHaveAttribute(
    'href',
    '/settings/scheduling?deck=' + id,
  )
  await panel(modal, 600, 588)
  await page.keyboard.press('Escape')
  await expect(button('Deck options')).toBeFocused()
  await button('More').click()
  await panel(modal, 600, 632)
  await modal.getByLabel('Deck name').fill(' ')
  await expect(button('Save changes')).toBeDisabled()
  await button('Export deck').click()
  await panel(modal, 600, 522)
  await modal.getByRole('switch').press('Space')
  await expect(button('Download CSV')).toBeEnabled()
})
