import { expect, test, type Locator, type Page } from '@playwright/test'

// These are browser checks against the actual loopback demo API. Do not use
// provider credentials, persisted state, or a route handler that fakes success.
const sizes = [
  { width: 1280, height: 720 },
  { width: 1280, height: 800 },
  { width: 1440, height: 960 },
  { width: 1920, height: 1080 },
]

const button = (page: Page | Locator, name: string) => page.getByRole('button', { name, exact: true })

async function open(page: Page, path: string) {
  await page.goto(path)
  await expect(page.locator('.local-demo-banner')).toContainText('Local demo')
  await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible()
  await expect(page.getByRole('main')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
}

async function fitsWidth(page: Page) {
  const view = await page.evaluate(() => ({
    width: window.innerWidth,
    content: document.documentElement.scrollWidth,
  }))
  expect(view.content, 'No horizontal page scrolling at ' + view.width).toBeLessThanOrEqual(view.width)
}

// Relative luminance for rendered *opaque solid-colour* UI tokens. Do not
// approximate translucent, photo-backed, disabled, or anti-aliased text here.
async function contrast(el: Locator) {
  return el.evaluate((node) => {
    function luminance(rgb: string) {
      if (!/^rgb\(/.test(rgb)) throw Error('Expected an opaque solid colour: ' + rgb)
      const [r, g, b] = rgb.match(/\d+/g)!.map((v) => {
        const s = Number(v) / 255
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      })
      return r * 0.2126 + g * 0.7152 + b * 0.0722
    }
    const style = getComputedStyle(node)
    const fg = luminance(style.color)
    const bg = luminance(style.backgroundColor)
    return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
  })
}

test('UX: desktop route geometry, keyboard order and visible focus', async ({ page }) => {
  await open(page, '/')
  const nav = page.getByRole('navigation')
  for (const el of [
    page.getByRole('link', { name: 'Flash Go home' }),
    nav.getByRole('link', { name: 'Study' }),
    nav.getByRole('link', { name: 'Decks' }),
    nav.getByRole('link', { name: 'Progress' }),
    nav.getByRole('link', { name: 'Anki', exact: true }),
    page.getByRole('link', { name: 'Settings' }),
    button(page, 'Profile menu'),
  ]) {
    await page.keyboard.press('Tab')
    await expect(el).toBeFocused()
    await expect(el).toHaveCSS('outline-style', 'solid')
  }
  const checks = [
    ['/', '.hero'],
    ['/decks', '.deck-card'],
    ['/notes', 'tbody tr'],
    ['/note-types', 'tbody tr'],
    ['/notes/new?type=basic', 'form#note'],
    ['/settings/study', '.settings form'],
    ['/settings/account', '.settings form'],
    ['/settings/trash', '.settings'],
  ]
  for (const [path, selector] of checks) {
    await open(page, path)
    await expect(page.locator(selector).first()).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    if (path === '/decks') {
      for (const cover of await page.locator('.deck-card > a').all())
        await expect(cover).toHaveAccessibleName(/^Open deck: .+/)
    }
    if (path === '/note-types')
      await expect(page.getByRole('columnheader', { name: 'Actions' })).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    for (const size of sizes) {
      await page.setViewportSize(size)
      await fitsWidth(page)
    }
  }
})

test('UX: seeded Progress retains usable reports beside short and long charts', async ({ page }) => {
  await open(page, '/progress')
  const dashboard = page.locator('.progress-dashboard')
  const reports = dashboard.locator('.reports')
  await expect(reports.getByRole('link')).toHaveCount(3)
  for (const size of sizes) {
    await page.setViewportSize(size)
    for (const days of [7, 90]) {
      await page.getByLabel('Date range').selectOption(days + 'd')
      await expect(dashboard.locator('.chart > div')).toHaveCount(days)
      // Both columns can be moving together during the entrance. Compare
      // their geometry in the same rendering frame, not two protocol calls.
      const { chart, panel } = await dashboard.evaluate((element) => ({
        chart: element.querySelector('.section-title')!.getBoundingClientRect().toJSON(),
        panel: element.querySelector('.reports')!.getBoundingClientRect().toJSON(),
      }))
      expect(chart.right).toBeLessThan(panel.left)
      expect(Math.abs(chart.top - panel.top)).toBeLessThan(1)
      await expect(reports.getByRole('link').last()).toBeInViewport({ ratio: 0.95 })
      await fitsWidth(page)
    }
  }
})

test('UX: dialogs return focus and forms reject blank data', async ({ page }) => {
  await open(page, '/decks')
  const create = button(page, 'Create deck')
  await create.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Create deck' })
  await expect(button(dialog, 'Close')).toBeFocused()
  await page.keyboard.press('Tab')
  const name = dialog.getByLabel('Deck name')
  await expect(name).toBeFocused()
  await name.fill('   ')
  const submit = button(dialog, 'Create deck')
  await expect(submit).toBeDisabled()
  await name.fill('Đồ vật · 物')
  await expect(submit).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(create).toBeFocused()
  await open(page, '/notes/new?type=basic')
  const form = page.locator('#note')
  await button(form, 'Save note').click()
  const front = form.getByLabel('Front *', { exact: true })
  await expect(front).toBeFocused()
  expect(await front.evaluate((e) => (e as HTMLInputElement).validity.valueMissing)).toBe(true)
})

test('UX: profile closes on Escape or Tab away without stealing a keyboard action', async ({ page }) => {
  await open(page, '/decks')
  const avatar = button(page, 'Profile menu')
  await avatar.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Account', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(avatar).toHaveAttribute('aria-expanded', 'false')
  await expect(avatar).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Shift+Tab')
  await expect(avatar).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('link', { name: 'Settings' })).toBeFocused()
})

test('UX: native buttons beat shortcuts; rating row fits laptop and full desktop', async ({ page }) => {
  // Isolate the single rating from other demo journeys and their daily limits.
  await open(page, '/decks')
  await button(page, 'Create deck').click()
  const modal = page.getByRole('dialog')
  const title = 'Keyboard check ' + crypto.randomUUID().slice(0, 8)
  await modal.getByLabel('Deck name').fill(title)
  await button(modal, 'Create deck').click()
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
  const path = new URL(page.url()).pathname
  await button(page, 'Add note').click()
  const form = page.locator('#note')
  await form.getByLabel('Front *', { exact: true }).fill('こんにちは')
  await form.getByLabel('Back *', { exact: true }).fill('Hello')
  await button(form, 'Save note').click()
  await expect(page.getByRole('heading', { name: 'Browse notes' })).toBeVisible()
  await open(page, path)
  const start = button(page, 'Start review')
  expect(await contrast(start)).toBeGreaterThanOrEqual(4.5)
  await start.click()
  const bookmark = button(page, 'Bookmark')
  await expect(bookmark).toBeVisible()
  await expect(page.getByRole('progressbar', { name: 'Session progress' })).toHaveAttribute(
    'aria-valuenow',
    '0',
  )
  const avatar = button(page, 'Profile menu')
  await avatar.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Escape')
  await expect(avatar).toBeFocused()
  await expect(modal).toHaveCount(0)
  await bookmark.focus()
  await page.keyboard.press('Space')
  await expect(bookmark).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, 'Show answer')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(modal).toHaveAccessibleName('Session paused')
  await page.keyboard.press('Escape')
  await expect(modal).toHaveCount(0)
  await expect(bookmark).toBeFocused()
  await button(page, 'Show answer').click()
  const grades = page.locator('.ratings button')
  await expect(grades).toHaveCount(4)
  await page.evaluate(() => document.fonts.ready)
  for (const grade of await grades.all()) expect(await contrast(grade)).toBeGreaterThanOrEqual(4.5)
  for (const size of sizes) {
    await page.setViewportSize(size)
    await page.evaluate(() => window.scrollTo(0, 0))
    await fitsWidth(page)
    await expect(page.locator('.ratings')).toBeInViewport({ ratio: 0.99 })
  }
  await page.keyboard.press('4')
  await expect(page.getByText('How you rated the cards')).toBeVisible()
})
