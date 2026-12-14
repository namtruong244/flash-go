import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'

// Hold a real demo GET until the rendered pending state has been inspected.
// This avoids timing assumptions and keeps successful responses unmodified.
async function hold(page: Page, path: string, fail = false) {
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  const requested = page.waitForRequest((r) => new URL(r.url()).pathname === '/v1' + path)
  await page.route(
    (url) => url.pathname === '/v1' + path,
    async (route) => {
      await gate
      if (fail) await route.fulfill({ status: 503, json: { code: 'BUSY', message: 'Try later.' } })
      else await route.continue()
    },
    { times: 1 },
  )
  return { requested, release }
}

async function capture(page: Page, name: string) {
  const dir = process.env.SKELETON_CAPTURE_DIR
  if (dir) {
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' })
  }
}

for (const [path, endpoint, variant, settled] of [
  ['/', '/study/today', 'study', '.study-panel'],
  ['/decks', '/decks', 'decks', '.deck-card'],
  ['/notes', '/notes', 'notes', '.note-records'],
  ['/notes/new', '/note-types', 'chooser', '.type-grid'],
  ['/notes/new?type=basic', '/note-types', 'editor', '.note-fields'],
  ['/note-types', '/note-types', 'types', '.type-library table'],
  ['/note-types/basic', '/note-types', 'studio', '.studio-top'],
  ['/progress', '/progress/summary', 'progress', '.progress-dashboard'],
  ['/progress/history', '/progress/history', 'history', '.review-log table'],
  ['/progress/upcoming', '/progress/upcoming', 'upcoming', '.forecast'],
  [
    '/progress/difficult',
    '/progress/difficult',
    'difficult',
    '.revisit-list > article, .revisit-list > p',
  ],
  ['/settings/scheduling', '/fsrs-presets', 'scheduling', '.preset-form'],
  ['/settings/trash', '/trash', 'trash', '.trash-list, [data-panel=trash] h3'],
]) {
  test(
    'a delayed ' + variant + ' response keeps the page usable until content arrives',
    async ({ page }) => {
      const { requested, release } = await hold(page, endpoint)
      try {
        await page.goto(path)
        await requested
        const pending = page.locator('main [data-skeleton="' + variant + '"]')
        await expect(pending).toBeVisible()
        await expect(pending.getByRole('status')).toHaveText(/^Loading /)
        await expect(pending.locator('[aria-busy=true] > [aria-hidden=true]')).toBeVisible()
        await expect(pending.locator('a,button,input,select,[tabindex]')).toHaveCount(0)
        await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible()
        await expect(
          page.getByText(/^(0 notes|No matching notes\.|No reviews yet\.|Trash is empty\.)$/),
        ).toHaveCount(0)
        await capture(page, variant + '-pending')
        await page.setViewportSize({ width: 390, height: 844 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
        await page.setViewportSize({ width: 1440, height: 960 })
      } finally {
        release()
      }
      await expect(page.locator(settled).first()).toBeVisible()
      await expect(page.locator('[data-skeleton]')).toHaveCount(0)
      await capture(page, variant + '-loaded')
    },
  )
}

test('boot, reduced motion, reconnect and a cached revisit do not replace usable data', async ({
  page,
}) => {
  const auth = await hold(page, '/me')
  const study = await hold(page, '/study/today')
  try {
    await page.goto('/')
    await auth.requested
    const shape = page.locator('[data-skeleton=study] .sk-shape')
    await expect(shape.locator('.sk-nav')).toBeVisible()
    await expect(shape).toHaveCSS('animation-name', 'sk-pulse')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(shape).toHaveCSS('animation-name', 'none')
    auth.release()
    await study.requested
    await expect(page.locator('main [data-skeleton=study]')).toBeVisible()
    await expect(shape.locator('.sk-nav')).toHaveCount(0)
    await page.evaluate(() => window.dispatchEvent(new Event('offline')))
    await expect(page.getByText('Offline. Waiting to reconnect…')).toBeVisible()
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(shape).toHaveCSS('animation-name', 'none')
  } finally {
    auth.release()
    study.release()
  }
  await expect(page.locator('.study-panel')).toBeVisible()
  await page.getByRole('navigation').getByText('Decks').click()
  await expect(page.locator('.deck-card').first()).toBeVisible()
  const requests: string[] = []
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/v1/study/today') requests.push(r.url())
  })
  await page.getByRole('navigation').getByText('Study').click()
  await expect(page.locator('.study-panel')).toBeVisible()
  await expect(page.locator('[data-skeleton]')).toHaveCount(0)
  expect(requests).toEqual([])
})

test('failed note search is not an empty success; retry restores the results', async ({ page }) => {
  const failure = await hold(page, '/notes', true)
  try {
    await page.goto('/notes')
    await failure.requested
    await expect(page.locator('main [data-skeleton=notes]')).toBeVisible()
    await page.getByRole('searchbox').focus()
  } finally {
    failure.release()
  }
  await expect(page.getByRole('alert')).toContainText('Try later.')
  await expect(page.locator('[data-skeleton]')).toHaveCount(0)
  await expect(page.getByText(/^(0 notes|No matching notes\.)$/)).toHaveCount(0)
  await expect(page.getByRole('searchbox')).toBeFocused()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.note-records tbody tr').first()).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('searchbox').fill('qa-no-result-4bf800bd')
  await expect(page.getByText('No matching notes.')).toBeVisible()
  await expect(page.getByText('0 notes', { exact: true })).toBeVisible()
})

test('archive retry opens the real list and closing restores keyboard focus', async ({ page }) => {
  await page.goto('/decks')
  const open = page.getByRole('button', { name: 'Archived decks' })
  await expect(open).toBeVisible()
  const archive = await hold(page, '/decks', true)
  const modal = page.getByRole('dialog')
  try {
    await open.click()
    await archive.requested
    await expect(modal.locator('[data-skeleton=archive]')).toBeVisible()
    await capture(page, 'archive-pending')
  } finally {
    archive.release()
  }
  await expect(modal.getByRole('alert')).toBeVisible()
  await expect(modal.getByText('No archived decks.')).toHaveCount(0)
  await modal.getByRole('button', { name: 'Try again' }).click()
  await expect(modal.locator('.scroll-list')).toBeVisible()
  await capture(page, 'archive-loaded')
  await page.keyboard.press('Escape')
  await expect(open).toBeFocused()
})

test('deep links use the destination shape instead of a generic page', async ({ page }) => {
  for (const [from, selector, variant, settled] of [
    ['/decks', '.deck-card a', 'deck', '.deck-hero'],
    ['/progress/history', '.review-log tbody a', 'timeline', '.timeline'],
  ]) {
    await page.goto(from)
    const href = await page.locator(selector).first().getAttribute('href')
    const path =
      variant === 'deck'
        ? href!
        : '/progress/cards/' + new URL(href!, page.url()).searchParams.get('card') + '/timeline'
    const response = await hold(page, path)
    try {
      await page.goto(href!)
      await response.requested
      await expect(page.locator('main [data-skeleton="' + variant + '"]')).toBeVisible()
      await capture(page, variant + '-pending')
    } finally {
      response.release()
    }
    await expect(page.locator(settled)).toBeVisible()
    await expect(page.locator('[data-skeleton]')).toHaveCount(0)
    await capture(page, variant + '-loaded')
  }
  await page.goto('/progress/timeline')
  await expect(page.getByText(/Choose a card from/)).toBeVisible()
  await expect(page.locator('[data-skeleton]')).toHaveCount(0)
})

test('linked cards show a local placeholder without replacing the note list', async ({ page }) => {
  await page.goto('/notes')
  const row = page.locator('.note-records tbody tr').first()
  const href = await row.getByRole('link', { name: /^Edit / }).getAttribute('href')
  const detail = await hold(page, href!)
  const modal = page.getByRole('dialog')
  try {
    await row.getByRole('button', { name: /^View cards/ }).click()
    await detail.requested
    await expect(modal.locator('[data-skeleton=linked]')).toBeVisible()
    await expect(page.locator('.note-records')).toBeVisible()
    await capture(page, 'linked-pending')
  } finally {
    detail.release()
  }
  await expect(modal.locator('[data-skeleton]')).toHaveCount(0)
  await expect(modal.locator('.line').first()).toBeVisible()
  await capture(page, 'linked-loaded')
})
