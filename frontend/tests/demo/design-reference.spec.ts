import { expect, test, type Locator } from '@playwright/test'

async function geometry(el: Locator) {
  await expect(el).toBeVisible()
  // Motion tests cover the transitions separately. Measure against Pencil
  // after any finite entrance on this element or its containing surface.
  await el.evaluate(async (node) => {
    const entrances: Animation[] = []
    for (
      let current: Element | null = node;
      current && current !== document.body;
      current = current.parentElement
    ) {
      entrances.push(
        ...current
          .getAnimations()
          .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime)),
      )
    }
    await Promise.allSettled(entrances.map((animation) => animation.finished))
  })
  const box = await el.boundingBox()
  if (!box) throw Error('Expected visible design element')
  return box
}

test('Pencil geometry: Today, Deck Library and Profile at 1440×960', async ({ page }) => {
  // These dimensions come from M0pyC, IM2Sm, and W5pAv.
  // Compare sizes of actual UI, not absolute y-coordinates with a demo banner.
  await page.goto('/')
  await expect(page.locator('.hero .cover')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const hero = await geometry(page.locator('.hero'))
  const art = await geometry(page.locator('.hero .cover'))
  expect(hero.width).toBe(1296)
  expect(hero.height).toBeGreaterThanOrEqual(423)
  expect(hero.height).toBeLessThan(480) // Demo decks may wrap a longer name.
  expect(art.x - hero.x).toBeCloseTo(581, 0)
  expect(art.width).toBeCloseTo(715, 0)

  const profile = page.getByRole('button', { name: 'Profile menu' })
  await profile.click()
  expect((await geometry(page.locator('.profile .popover'))).width).toBe(359)
  await page.keyboard.press('Escape')
  await expect(profile).toBeFocused()

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Decks' }).click()
  await expect(page.locator('.deck-card').first().getByRole('heading')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const card = await geometry(page.locator('.deck-card').first())
  const cover = await geometry(page.locator('.deck-card img').first())
  expect(card.width).toBe(420)
  await expect(page.locator('.deck-card').first()).toHaveCSS('min-height', '505px')
  expect(card.height).toBeGreaterThanOrEqual(505)
  expect(cover.height).toBeCloseTo(222, 0)
  expect((await geometry(page.locator('.deck-grid ~ .tools'))).height).toBe(102)
})
