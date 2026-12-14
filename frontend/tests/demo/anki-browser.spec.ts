import { expect, test, type APIRequestContext } from '@playwright/test'
import { randomUUID } from 'node:crypto'

async function local(
  request: APIRequestContext,
  method: string,
  path: string,
  expected: number,
  data?: Record<string, unknown>,
) {
  const res = await request.fetch('/v1' + path, {
    method,
    data,
    maxRedirects: 0,
    headers: { Authorization: 'Bearer dev' },
  })
  expect(res.status(), `${method} ${path}`).toBe(expected)
  return res.json()
}

test('Anki 26.11: first Hard repeats a new card, while graduating with Easy settles it', async ({
  request,
  page,
  baseURL,
}) => {
  // Real UI and loopback Go service. Never grade an existing account or a
  // persisted dev database from this test.
  expect(baseURL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
  const status = await request.get('/v1/demo/status', { maxRedirects: 0 })
  expect(await status.json()).toMatchObject({ seeded: true, data: 'in-memory' })
  const { deckId } = await local(request, 'POST', '/decks', 201, {
    name: 'Anki comparison ' + randomUUID().slice(0, 8),
    fsrsPresetId: 'everyday',
    defaultNoteTypeId: 'basic',
  })
  for (const front of ['indigo audit', 'ochre audit']) {
    await local(request, 'POST', '/notes', 201, {
      deckId,
      noteTypeId: 'basic',
      fields: { front, back: front + ' meaning' },
    })
  }
  const v = await local(request, 'POST', '/study/sessions', 201, {
    mode: 'deck_review',
    order: 'new_first',
    deckId,
    newLimit: 2,
    reviewLimit: 0,
  })
  const { sessionId } = v
  expect(v.cards).toHaveLength(2)
  const [first, second] = v.cards.map((card: { fields: { front: string } }) => card.fields.front)
  const review = '/review/' + sessionId
  const open = () => page.getByRole('button', { name: 'Show answer', exact: true })
  const rate = async (name: string) => {
    const button = page.getByRole('button', { name: new RegExp('^' + name, 'i') })
    await expect(button).toBeEnabled()
    const [response] = await Promise.all([
      page.waitForResponse((res) => res.url().endsWith('/v1/study/sessions/' + sessionId + '/reviews')),
      button.click(),
    ])
    expect(response.status()).toBe(200)
  }
  await page.goto(review)
  await expect(page.getByText(first, { exact: true }).last()).toBeVisible()
  await open().click()
  await rate('Hard')

  // Finish other available cards before learning ahead. The original attempt
  // was not a graduation, even though it wasn't Again.
  await expect(page.getByText(second, { exact: true }).last()).toBeVisible()
  await open().click()
  await rate('Easy')
  await expect(page.getByText(first, { exact: true }).last()).toBeVisible()

  await page.reload()
  await expect(page.getByText(first, { exact: true }).last()).toBeVisible()
  await open().click()
  await rate('Easy')
  await expect(page.getByText(/Session complete/i).first()).toBeVisible()
})
