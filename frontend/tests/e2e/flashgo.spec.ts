import { test, expect, type Page } from '@playwright/test'

// One browser, one new in-memory identity. Each step exercises the actual
// client and HTTP service. Only an initial invitation rejection is simulated;
// the dev service handles the successful session and all learner operations.
test('A–E: onboarding, study, editing, templates and portable data', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const link = (name: string) => page.getByRole('link', { name, exact: true })
  const snap = async (name: string) => {
    if (process.env.FLASH_GO_CAPTURE) {
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: 'test-results/' + name + '.png', fullPage: true })
    }
  }
  const failures: string[] = []
  page.on('pageerror', (e) => {
    failures.push(e.message)
    console.warn(e.message)
  })
  page.on('response', (r) => {
    if (r.url().includes('/v1/') && !r.ok() && r.status() !== 403) console.warn(r.status(), r.url())
  })
  await test.step('A: first study plan and starter deck', async () => {
    await page.goto('/')
    await expect(button('Continue locally')).toBeVisible()
    await snap('welcome')
    await page.route(
      '**/v1/auth/sessions/register',
      (route) =>
        route.fulfill({
          status: 403,
          json: { code: 'forbidden', message: 'This account is not on the invitation list.' },
        }),
      { times: 1 },
    )
    await button('Continue locally').click()
    await expect(page.getByRole('alert')).toContainText('invitation list')
    expect(await page.evaluate(() => sessionStorage.getItem('flash-go.access'))).toBeNull()
    await button('Continue locally').click()
    await page.getByLabel('Your name').fill('Minh')
    await page
      .getByLabel('Time zone')
      .selectOption(new Date().getUTCHours() === 20 ? 'UTC' : 'Asia/Ho_Chi_Minh')
    await button('Continue').click()
    await button('Add deck and start').click()
    await expect(button('Start review')).toBeVisible()
    await snap('dashboard')
  })
  await test.step('B: session, keyboard review, undo and pause', async () => {
    const calls: string[] = []
    page.on('request', (r) => {
      if (r.url().includes('/v1/study/sessions'))
        calls.push(r.method() + ' ' + new URL(r.url()).pathname)
    })
    const [started] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/v1/study/sessions')),
      button('Start review').click(),
    ])
    const bundle = await started.json()
    expect(bundle.cards).toHaveLength(4)
    expect(bundle.cards[0].intervalPreviews).toHaveProperty('good')
    expect(calls).toEqual(['POST /v1/study/sessions'])
    await expect(button('Show answer')).toBeVisible()
    await snap('question')
    await page.keyboard.press('Space')
    await expect(button('Back to question')).toBeVisible()
    await snap('answer')
    expect(calls).toEqual(['POST /v1/study/sessions'])
    await page.keyboard.press('3')
    await expect(page.getByText('1 rating · 4 cards left')).toBeVisible()
    await page.keyboard.press('Control+z')
    await expect(page.getByText(/0 of \d+ reviewed/)).toBeVisible()
    await page.keyboard.press('Space')
    await page.keyboard.press('2')
    await expect(page.getByText('1 rating · 4 cards left')).toBeVisible()
    await page.keyboard.press('Escape')
    await Promise.all([page.waitForURL((url) => url.pathname === '/'), button('Finish later').click()])
    await expect(button('Resume study')).toBeVisible()
    await page.reload()
    await button('Resume study').click()
    await expect(page.getByText('1 rating · 4 cards left')).toBeVisible()
    await expect(button('Bookmark')).toBeVisible()
    await page.keyboard.press('b')
    await expect(button('Bookmark')).toHaveAttribute('aria-pressed', 'true')
    for (let i = 0; i < 4; i++) {
      await button('Show answer').click()
      await page.locator('button.easy').click()
    }
    await expect(page.getByText('How you rated the cards')).toBeVisible()
    await snap('summary')
    await link('Progress').click()
    await expect(page.getByText('Daily reviews')).toBeVisible()
    await page.getByRole('link', { name: /Review history/ }).click()
    await expect(page.getByRole('link', { name: 'Card timeline →' })).toHaveCount(5)
    await page.getByRole('link', { name: 'Card timeline →' }).first().click()
    await expect(page.getByRole('heading', { name: 'Review timeline' })).toBeVisible()
    await expect(page.getByText(/desired retention/)).toBeVisible()
  })
  await test.step('C: create a deck and author a note', async () => {
    await link('Decks').click()
    await expect(button('Create deck')).toBeVisible()
    await snap('decks')
    await button('Create deck').click()
    await page.getByLabel('Deck name').fill('Field test')
    await page.getByRole('dialog').getByRole('button', { name: 'Create deck' }).click()
    await expect(page.getByRole('heading', { name: 'Field test' })).toBeVisible()
    await button('Add note').click()
    await author(page, 'Front', 'perch', 'Back', 'To sit on a branch')
    await expect(page.getByText('perch', { exact: true })).toBeVisible()
    await snap('notes')
    await button('View cards').click()
    await expect(page.getByRole('dialog').getByText('Card 1')).toBeVisible()
    await button('Close').click()
  })
  await test.step('D: create and customize a note type', async () => {
    await button('Note types').click()
    await button('Create note type').click()
    const modal = page.getByRole('dialog')
    await modal.getByLabel('Name').fill('Bird vocabulary')
    await modal.getByRole('button', { name: 'Create note type' }).click()
    await button('Manage fields').click()
    await button('Add field').click()
    await modal.getByLabel('Name').fill('Memory cue')
    await button('Add field').click()
    await expect(modal.getByRole('heading', { name: 'Manage fields' })).toBeVisible()
    await button('Save fields').click()
    await expect(modal).not.toBeVisible()
    await button('Memory cue').click()
    await modal.getByLabel('Block style').selectOption('callout')
    await button('Done').click()
    await button('Save template').click()
    await expect(page.locator('.example-card .callout')).toBeVisible()
    await button('Add template').click()
    await modal.getByLabel('Name').fill('Listen → Word')
    await modal.getByRole('button', { name: 'Add template' }).click()
    await expect(page.getByLabel('Template name')).toHaveValue('Listen → Word')
    await button('HTML / CSS').click()
    await page.getByLabel('Template code').fill('<b>{{Front}}</b><script>throw Error("unsafe")</script>')
    await button('Back').click()
    await page
      .getByLabel('Template code')
      .fill('{{#Memory cue}}<strong>{{Memory cue}}</strong>{{/Memory cue}}')
    await expect(page.getByText('Valid template')).toBeVisible()
    const [saved] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/templates/')),
      button('Save template').click(),
    ])
    expect(await saved.text()).not.toContain('<script>')
    await expect(page.getByText('Card layout saved.')).toBeVisible()
    await button('Preview both sides').click()
    await expect(modal).toBeVisible()
    await button('Show back').click()
    await expect(modal.getByText('Memory cue')).toBeVisible()
    await button('Previous').click()
    await expect(button('Show back')).toBeVisible()
    await button('Close').click()
    await snap('template')
  })
  await test.step('E: trash and restore an authored note', async () => {
    await link('Decks').click()
    await link('Field test').click()
    await button('Import').click()
    const modal = page.getByRole('dialog')
    await modal.locator('input[type=file]').setInputFiles({
      name: 'birds.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        'Front,Back,Tags\nperch,duplicate,birds\n,No word,invalid\nfledge,,invalid\nwing,cánh,birds\nbeak,mỏ,birds',
      ),
    })
    await button('Map columns').click()
    await button('Import notes').click()
    for (const n of [3, 4]) await expect(modal.getByText(new RegExp('Row ' + n + ' · '))).toBeVisible()
    const [request] = await Promise.all([
      page.waitForRequest((r) => r.url().endsWith('/imports/commit')),
      button('Skip 2 rows').click(),
    ])
    expect(request.headers()['idempotency-key']).toMatch(/^[a-f0-9-]{36}$/)
    await expect(modal.getByText(/2 notes added/)).toBeVisible()
    await expect(modal.getByText(/Skipped:.*perch/i)).toBeVisible()
    await button('View deck').click()
    await button('More').click()
    await button('Export deck').click()
    const [zip] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()])
    expect(zip.suggestedFilename()).toMatch(/\.zip$/)
    await button('Close').click()
    await button('Browse notes').click()
    for (const word of ['perch', 'wing', 'beak']) await page.getByLabel('Select ' + word).check()
    await button('Move to Trash').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Move to Trash' }).click()
    await expect(page.getByText('perch', { exact: true })).not.toBeVisible()
    await link('Settings').click()
    await link('Trash').click()
    await expect(page.getByText('perch', { exact: true })).toBeVisible()
    for (let i = 3; i > 0; i--) {
      await expect(button('Restore')).toHaveCount(i)
      await button('Restore').first().click()
    }
    await expect(page.getByText('Trash is empty.')).toBeVisible()
    await link('Account').click()
    const [backup] = await Promise.all([
      page.waitForEvent('download'),
      button('Download account backup').click(),
    ])
    expect(backup.suggestedFilename()).toMatch(/\.zip$/)
  })
  expect(failures).toEqual([])
})
async function author(page: Page, label: string, front: string, other: string, back: string) {
  await page.getByLabel(label + ' *', { exact: true }).fill(front)
  await page.getByLabel(other + ' *', { exact: true }).fill(back)
  await page.locator('#note').getByRole('button', { name: 'Save note' }).click()
}
