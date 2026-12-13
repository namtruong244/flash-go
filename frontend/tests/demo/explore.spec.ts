import { randomUUID } from 'node:crypto'
import { expect as assertion, test, type APIRequestContext, type Page } from '@playwright/test'

const expect = assertion.configure({ timeout: 12_000 })

// Each run creates throwaway decks. Never modify an existing library.
test.beforeEach(async ({ request, baseURL }) => {
  expect(baseURL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
  const status = await request.get('/v1/demo/status', { maxRedirects: 0 })
  expect(status.status()).toBe(200)
  expect(await status.json()).toMatchObject({ seeded: true, data: 'in-memory', providers: 'fixtures' })
})

function fixture(request: APIRequestContext) {
  const send = async (path: string, method = 'GET', data?: Record<string, unknown>) => {
    const r = await request.fetch('/v1' + path, {
      method,
      data,
      maxRedirects: 0,
      headers: { Authorization: 'Bearer dev' },
    })
    expect(r.ok(), method + ' ' + path).toBe(true)
    return r.json()
  }
  const deck = async () => {
    const d = await send('/decks', 'POST', { name: 'Explore ' + randomUUID().slice(0, 8) })
    return d.deckId as string
  }
  const session = async () => {
    const deckId = await deck()
    for (let i = 0; i < 3; i++) {
      await send('/notes', 'POST', {
        deckId,
        noteTypeId: 'basic',
        fields: { front: 'Edge ' + i, back: 'Answer ' + i },
      })
    }
    return (await send('/study/sessions', 'POST', {
      deckId,
      mode: 'deck_review',
      newLimit: 3,
      reviewLimit: 0,
    })) as {
      sessionId: string
      cards: { cardId: string; noteId: string; fields: { front: string } }[]
    }
  }
  return { send, deck, session }
}
const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const discard = 'Discard conflicting rating and reload'
const waitRating = (page: Page) =>
  page.waitForResponse((r) => r.url().endsWith('/reviews') && r.request().method() === 'POST')

test('explore: separate tabs rate a stale card, then explicitly recover the authoritative cursor', async ({
  page,
  context,
  request,
}) => {
  const s = await fixture(request).session()
  const other = await context.newPage()
  for (const tab of [page, other]) {
    await tab.goto('/review/' + s.sessionId)
    await btn(tab, 'Show answer').click()
    await expect(btn(tab, 'Back to question')).toBeVisible()
  }
  const accepted = waitRating(page)
  await page.keyboard.press('3')
  expect((await accepted).status()).toBe(200)
  await expect(page.getByRole('status', { name: 'Synced' })).toBeVisible()
  const stale = waitRating(other)
  await other.keyboard.press('4')
  expect((await stale).status()).toBe(409)
  await expect(btn(other, discard)).toBeVisible()
  await other.reload()
  await expect(btn(other, discard)).toBeVisible()
  await btn(other, discard).click()
  await expect(other.getByText('1 of 3 reviewed')).toBeVisible()
  await expect(other.getByText(s.cards[1].fields.front, { exact: true })).toBeVisible()
  await expect(other.getByRole('alert')).toHaveCount(0)
  await btn(other, 'Show answer').click()
  const next = waitRating(other)
  await other.keyboard.press('3')
  expect((await next).status()).toBe(200)
  await expect(other.getByText('2 of 3 reviewed')).toBeVisible()
})

test('explore: server accepts a rating but the browser loses the ACK; retry reuses its UUID', async ({
  page,
  request,
}) => {
  const s = await fixture(request).session()
  await page.goto('/review/' + s.sessionId)
  await btn(page, 'Show answer').click()
  const ids: string[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('/reviews')) ids.push(r.postDataJSON().reviewEventId)
  })
  // Send the original request to the real loopback server. Drop just its response.
  await page.route(
    '**/reviews',
    async (route) => {
      const accepted = await route.fetch()
      expect(accepted.status()).toBe(200)
      await route.abort('failed')
    },
    { times: 1 },
  )
  await page.keyboard.press('3')
  await expect(btn(page, 'Try again')).toBeVisible()
  await expect(btn(page, discard)).toHaveCount(0)
  const retry = waitRating(page)
  await btn(page, 'Try again').click()
  expect(await (await retry).json()).toMatchObject({ deduplicated: true, reviewedCount: 1 })
  expect(ids).toHaveLength(2)
  expect(ids[1]).toEqual(ids[0])
  await expect(page.getByRole('status', { name: 'Synced' })).toBeVisible()
  await page.reload()
  await expect(page.getByText('1 of 3 reviewed')).toBeVisible()
  await page.getByRole('link', { name: 'Decks', exact: true }).click()
  await page.goBack()
  await expect(page.getByText('1 of 3 reviewed')).toBeVisible()
})

test('explore: a missing session does not erase the following valid rating during migration', async ({
  page,
  request,
}) => {
  const s = await fixture(request).session()
  await page.goto('/')
  await expect(page.getByText(/Local demo · sample data/)).toBeVisible()
  const events = ['missing-session', s.sessionId].map((sessionId) => ({
    sessionId,
    reviewEventId: randomUUID(),
    cardId: s.cards[0].cardId,
    rating: 'good',
    durationMs: 1500,
  }))
  // Seed only the legacy queue of this synthetic demo, not any other browser data.
  await page.evaluate((rows) => {
    const instance = sessionStorage.getItem('flash-go.demo-key')
    if (!instance) throw Error('Expected a demo instance')
    localStorage.setItem('flash-go.reviews.dev.demo.' + instance, JSON.stringify(rows))
  }, events)
  const rejected = waitRating(page)
  await page.goto('/review/' + s.sessionId)
  expect((await rejected).status()).toBe(404)
  await expect(btn(page, discard)).toBeVisible()
  const valid = waitRating(page)
  await btn(page, discard).click()
  const saved = await valid
  expect(saved.request().postDataJSON().reviewEventId).toEqual(events[1].reviewEventId)
  expect(saved.status()).toBe(200)
  await expect(page.getByText('1 of 3 reviewed')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('explore: delete the next card while paused and resume without a stale prompt', async ({
  page,
  request,
}) => {
  const f = fixture(request),
    s = await f.session()
  await page.goto('/review/' + s.sessionId)
  await btn(page, 'Pause').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('b')
  await page.keyboard.press('3')
  await expect(dialog).toContainText('0 of 3 reviewed')
  await btn(page, 'Finish later').click()
  await expect(btn(page, 'Resume study')).toBeVisible()
  await f.send('/notes/' + s.cards[0].noteId, 'DELETE')
  await btn(page, 'Resume study').click()
  await expect(page.getByText('0 of 2 reviewed')).toBeVisible()
  await expect(page.getByText(s.cards[1].fields.front, { exact: true })).toBeVisible()
})

test('explore: malformed CSV, change file, repeated confirmation and an empty/deleted deck', async ({
  page,
  request,
}) => {
  const f = fixture(request),
    did = await f.deck()
  const commits: string[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('/imports/commit')) commits.push(r.headers()['idempotency-key'])
  })
  await page.goto('/decks/' + did)
  await expect(btn(page, 'Add first note')).toBeVisible()
  await btn(page, 'Import').click()
  const modal = page.getByRole('dialog')
  const file = modal.locator('input[type=file]')
  async function preview(buffer: Buffer) {
    await file.setInputFiles({ name: 'attempt.csv', mimeType: 'text/csv', buffer })
    await btn(page, 'Map columns').click()
  }
  const errors: [Buffer, RegExp][] = [
    [Buffer.from('Front,Back\n"unclosed,unicode'), /invalid CSV/i],
    [Buffer.from('Front,Front\na,b'), /unique/i],
    [Buffer.from([0xff, 0x89]), /UTF-8/i],
    [Buffer.from('Front,Back'), /one data row/i],
  ]
  for (const [bytes, expected] of errors) {
    await preview(bytes)
    await expect(modal.getByRole('alert')).toContainText(expected)
  }
  expect(commits).toHaveLength(0)
  await preview(Buffer.from('Front,Back\nold-row,do not import'))
  await btn(page, 'Change file').click()
  await expect(file).toHaveValue('')
  await expect(btn(page, 'Map columns')).toBeDisabled()
  await preview(Buffer.from('Front,Back\nedge,meaning\nEDGE,new\n,empty\nvalid,yes'))
  await btn(page, 'Import notes').click()
  // Keep the real confirmation in flight so the second click cannot land on
  // an unrelated button that replaces it after the real response.
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/imports/commit', async (route) => {
    await gate
    await route.continue()
  })
  try {
    await btn(page, 'Skip 1 row').dblclick()
  } finally {
    release()
  }
  await expect(modal).toContainText('2 notes added')
  await expect(modal).toContainText('Skipped: EDGE')
  expect(commits).toHaveLength(1)
  expect(commits[0]).toBeTruthy()
  expect((await f.send('/decks/' + did)).noteCount).toBe(2)
  await f.send('/decks/' + did, 'DELETE')
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('Deck not found')
})

test('explore: another tab saving successfully cannot erase a different unsent rating', async ({
  page,
  context,
  request,
}) => {
  const f = fixture(request)
  const a = await f.session(),
    b = await f.session()
  const other = await context.newPage()
  for (const [tab, id] of [
    [page, a.sessionId],
    [other, b.sessionId],
  ] as const) {
    await tab.goto('/review/' + id)
    await btn(tab, 'Show answer').click()
  }
  let first = ''
  await page.route(
    '**/reviews',
    (route) => {
      first = route.request().postDataJSON().reviewEventId
      return route.abort('failed')
    },
    { times: 1 },
  )
  await page.locator('button.good').click()
  await expect(btn(page, 'Try again')).toBeVisible()
  const saved = waitRating(other)
  await other.locator('button.easy').click()
  expect((await saved).status()).toBe(200)
  await expect(other.getByRole('status', { name: 'Synced' })).toBeVisible()
  const retry = waitRating(page)
  await page.reload()
  const result = await retry
  expect(result.status()).toBe(200)
  expect(result.request().postDataJSON().reviewEventId).toBe(first)
  await expect(page.getByText('1 of 3 reviewed')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})
