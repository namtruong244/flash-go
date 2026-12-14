import { expect, test, type APIRequestContext, type Page, type Locator } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const viewports = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 852, height: 768 },
  { width: 1024, height: 768 },
  { width: 1440, height: 960 },
]
const wide = (base: string, n: number) => Array.from(base.repeat(n)).slice(0, n).join('')
const passage = wide('Tiếng Việt có dấu · 日本語の長い文章 · English notes 🧠\n', 4000)
const unbroken = wide('WWWĐẶCĐIỂMWWW', 4000)

function api(request: APIRequestContext) {
  return async (path: string, data?: object, method = data ? 'POST' : 'GET') => {
    const response = await request.fetch('/v1' + path, {
      headers: { Authorization: 'Bearer dev' },
      method,
      data,
    })
    expect(response.ok(), method + ' ' + path + ': ' + (await response.text())).toBeTruthy()
    return response.json()
  }
}

type Finding = { screen: string; viewport: string; issue: string; detail?: unknown }

async function inspect(page: Page, label: string, findings: Finding[], control?: Locator) {
  for (const viewport of viewports) {
    const vp = viewport.width + '×' + viewport.height
    await page.setViewportSize(viewport)
    await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
    })
    const size = await page.evaluate(() => {
      const viewport = document.documentElement.clientWidth
      const scrollWidth = document.documentElement.scrollWidth
      const overflow = [...document.querySelectorAll('main *, .profile .popover *')]
        .flatMap((e) => {
          const b = e.getBoundingClientRect()
          if (!b.width || !b.height || (b.right <= viewport + 1 && b.left >= -1)) return []
          if (e.closest('.table-scroll, .photos, .field-scroll')) return []
          return [
            {
              node: e.tagName + '.' + (e.getAttribute('class') || ''),
              x: Math.round(b.left),
              right: Math.round(b.right),
            },
          ]
        })
        .slice(0, 12)
      return { viewport, scrollWidth, overflow }
    })
    if (size.scrollWidth > size.viewport + 1)
      findings.push({ screen: label, viewport: vp, issue: 'Page scrolls horizontally', detail: size })
    if (control) {
      const check = control.first()
      try {
        await check.scrollIntoViewIfNeeded({ timeout: 1250 })
        const bb = await check.boundingBox()
        if (!bb || bb.x < -1 || bb.x + bb.width > size.viewport + 1) {
          findings.push({
            screen: label,
            viewport: vp,
            issue: 'Key control partly off-screen',
            detail: bb,
          })
        } else if (await check.isEnabled()) {
          await check.click({ trial: true, timeout: 1250 })
        }
      } catch (e) {
        findings.push({
          screen: label,
          viewport: vp,
          issue: 'Key control unreachable',
          detail: String(e).slice(0, 1100),
        })
      }
    }
    const dir = process.env.FLASH_GO_LONG_LAYOUT_AUDIT
    if (dir && viewport.width === 390) {
      await mkdir(dir, { recursive: true })
      await page.screenshot({ path: join(dir, label + '.png'), animations: 'disabled' })
      await writeFile(join(dir, 'findings.json'), JSON.stringify(findings, null, 2))
    }
  }
}

test('long valid Flash Go content keeps key controls reachable across six viewport sizes', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const send = api(request)
  const suffix = randomUUID().slice(0, 5)
  const typeName = wide('カスタムカードの名前ĐịadanhViệtNam', 75) + suffix
  const deckName = wide('WWWTừVựng日本語JAPANESE', 95) + suffix
  const { noteTypeId } = await send('/note-types', { name: typeName, cloneFromNoteTypeId: 'basic' })
  const { deckId } = await send('/decks', {
    name: deckName,
    defaultNoteTypeId: noteTypeId,
    fsrsPresetId: 'everyday',
  })
  const { noteId } = await send('/notes', {
    deckId,
    noteTypeId,
    fields: { front: unbroken, back: passage },
  })
  const findings: Finding[] = []
  async function visit(url: string, label: string, ready: Locator, control?: Locator) {
    await page.goto(url)
    await expect(ready.first()).toBeVisible()
    await inspect(page, label, findings, control)
  }

  await visit(
    '/decks/' + deckId,
    'deck-detail',
    page.getByRole('heading', { name: deckName }),
    page.getByRole('button', { name: 'Add note', exact: true }),
  )
  expect(
    (await page.locator('.details .line').first().boundingBox())!.height,
    'recent-note preview stays a preview',
  ).toBeLessThan(170)
  await page.getByRole('button', { name: 'Deck options' }).click()
  await inspect(
    page,
    'deck-options',
    findings,
    page.getByRole('dialog').getByRole('button', { name: 'Done' }),
  )
  await page.keyboard.press('Escape')

  await visit(
    '/decks',
    'deck-library',
    page.locator('.deck-card').filter({ hasText: deckName }),
    page.getByRole('link', { name: 'Open deck: ' + deckName }),
  )
  await visit(
    '/notes?deck=' + deckId,
    'note-list',
    page.locator('.note-records tbody tr'),
    page.getByRole('searchbox'),
  )
  await page.locator('.note-records tbody tr').first().locator('button[aria-expanded]').click()
  await expect(page.locator('.note-result')).toBeVisible()
  await inspect(page, 'note-preview', findings, page.getByRole('button', { name: 'Close preview' }))
  await page.getByRole('button', { name: 'Close preview' }).click()
  await page
    .getByRole('button', { name: /^View cards for / })
    .first()
    .click()
  await expect(page.getByRole('dialog', { name: 'Linked cards' })).toBeVisible()
  await expect(
    page
      .getByRole('dialog')
      .getByRole('link', { name: /Card timeline/ })
      .first(),
  ).toBeVisible()
  await inspect(
    page,
    'linked-cards',
    findings,
    page.getByRole('dialog').getByRole('button', { name: 'Close' }),
  )
  await page.keyboard.press('Escape')

  await visit(
    '/notes/' + noteId,
    'note-editor',
    page.getByLabel('Front *', { exact: true }),
    page.getByRole('button', { name: 'Save note' }),
  )
  await expect(page.getByRole('combobox', { name: 'Deck', exact: true })).toHaveValue(deckId)
  await expect(page.getByLabel('Front *', { exact: true })).toHaveValue(unbroken)
  await expect(page.getByLabel('Back *', { exact: true })).toHaveValue(passage.replaceAll('\n', ''))
  await visit(
    '/note-types/' + noteTypeId,
    'template-studio',
    page.locator('.studio-top'),
    page.getByRole('button', { name: 'Preview both sides' }),
  )
  await visit(
    '/note-types',
    'note-types',
    page.getByText(typeName, { exact: true }),
    page.getByText(typeName, { exact: true }),
  )

  const session = await send('/study/sessions', {
    deckId,
    mode: 'deck_review',
    newLimit: 1,
    reviewLimit: 0,
  })
  await visit(
    '/review/' + session.sessionId,
    'review-question',
    page.locator('.review.asking'),
    page.getByRole('button', { name: 'Show answer' }),
  )
  await page.getByRole('button', { name: 'Show answer' }).click()
  await inspect(page, 'review-answer', findings, page.locator('.ratings button.good'))
  await page.locator('.ratings button.easy').click()
  await expect(page.getByText('How you rated the cards')).toBeVisible()
  await inspect(page, 'session-complete', findings, page.getByRole('link', { name: /Back to Study/ }))
  await visit(
    '/progress?deck=' + deckId,
    'progress-summary',
    page.locator('.progress-dashboard'),
    page.getByLabel('Deck'),
  )
  await visit(
    '/progress/history?deck=' + deckId,
    'progress-history',
    page.locator('.review-log tbody tr'),
    page.getByLabel('Deck'),
  )

  const user = await send('/me')
  try {
    const displayName = wide('TênNgườiDùngDàiKhôngXuốngDòng日本語', 80)
    await send('/me', { displayName }, 'PATCH')
    await visit(
      '/settings/account',
      'account',
      page.locator('form.account-prefs'),
      page.getByRole('button', { name: 'Save changes' }),
    )
    await page.getByRole('button', { name: 'Profile menu' }).click()
    await expect(page.getByText(displayName, { exact: true })).toBeVisible()
    await inspect(
      page,
      'profile-menu',
      findings,
      page.getByRole('button', { name: 'Sign out', exact: true }),
    )
    await page.keyboard.press('Escape')
  } finally {
    await send('/me', { displayName: user.displayName }, 'PATCH')
  }

  const dir = process.env.FLASH_GO_LONG_LAYOUT_AUDIT
  if (dir) await writeFile(join(dir, 'findings.json'), JSON.stringify(findings, null, 2))
  expect(findings).toEqual([])
})

test('long CSV captions and long cloze choices stay usable from source to grading', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const send = api(request)
  const findings: Finding[] = []
  const id = randomUUID().slice(0, 7)
  const basic = await send('/decks', {
    name: 'Long CSV ' + id,
    defaultNoteTypeId: 'basic',
    fsrsPresetId: 'everyday',
  })
  const deck = await send('/decks', {
    name: wide('LongClozeChoice', 93) + id,
    defaultNoteTypeId: 'cloze',
    fsrsPresetId: 'everyday',
  })
  const answer = wide('KEYĐẶCLONG', 200)
  const choices = Array.from({ length: 6 }, (_, i) => ({
    text: i + 1 + wide('DistractorWithNoSpaces', 199),
    rationale: wide('Lý do dài · 日本語の説明 · ', 300),
  }))
  // The valid answer is distinct from each of the six valid distractors.
  await send('/notes', {
    deckId: deck.deckId,
    noteTypeId: 'cloze',
    fields: { front: answer + ' ' + wide(' Tiếng Việt có dấu 日本語 English.', 500) },
    clozeConfig: {
      gaps: [
        {
          gapIndex: 1,
          start: 0,
          end: answer.length,
          answer,
          hint: wide('VietnameseHint', 200),
          choices,
        },
      ],
    },
  })

  await page.goto('/decks/' + basic.deckId)
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  const modal = page.getByRole('dialog')
  const header1 = wide('WWSourceColumnTiếngViệt日本語', 100)
  const header2 = wide('WWMeaningColumnTiếngViệt日本語', 100)
  await modal.locator('input[type=file]').setInputFiles({
    name: wide('LongCSVFilenameNoSpaces', 180) + '.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      header1 + ',' + header2 + '\n' + wide(unbroken, 1200) + ',' + wide('日本語Đápán', 1400),
    ),
  })
  const map = modal.getByRole('button', { name: 'Map columns', exact: true })
  await expect(map).toBeEnabled()
  await inspect(page, 'csv-selected', findings, map)
  await map.click()
  const mapping = modal.getByRole('combobox', { name: 'Map ' + header1, exact: true })
  await expect(mapping).toBeVisible()
  await inspect(page, 'csv-mapping', findings, mapping)
  await page.setViewportSize({ width: 320, height: 568 })
  const sample = modal.locator('.column-map small').first()
  expect((await sample.boundingBox())!.height, 'CSV mapping sample remains a preview').toBeLessThan(85)
  await mapping.selectOption('front')
  await modal.getByRole('combobox', { name: 'Map ' + header2, exact: true }).selectOption('back')
  await modal.getByRole('button', { name: 'Import notes', exact: true }).click()
  await expect(modal.getByRole('heading', { name: '1 note added' })).toBeVisible()
  await inspect(page, 'csv-result', findings, modal.getByRole('button', { name: 'Close', exact: true }))
  const recent = await send('/decks/' + basic.deckId)
  const imported = await send('/notes/' + recent.recentlyEdited[0].noteId)
  expect(imported.fields).toMatchObject({ front: wide(unbroken, 1200), back: wide('日本語Đápán', 1400) })

  const session = await send('/study/sessions', {
    deckId: deck.deckId,
    mode: 'deck_review',
    newLimit: 1,
    reviewLimit: 0,
  })
  await page.goto('/review/' + session.sessionId)
  const options = page.getByRole('group', { name: 'Choose one answer' })
  const distractor = options.getByRole('button').last()
  await expect(distractor).toBeVisible()
  await inspect(page, 'cloze-choices', findings, distractor)
  await page.setViewportSize({ width: 320, height: 568 })
  const boxes = await options.getByRole('button').evaluateAll((nodes) =>
    nodes.map((n) => {
      const { x, height } = n.getBoundingClientRect()
      return { x, height }
    }),
  )
  expect(boxes.every((b) => b.x === boxes[0].x && b.height < 280)).toBeTruthy()
  await distractor.click()
  await expect(page.locator('.review.answered')).toBeVisible()
  await inspect(page, 'cloze-feedback', findings, page.locator('.ratings button.good'))
  await page.locator('.ratings button.easy').click()
  await expect(page.getByText('How you rated the cards')).toBeVisible()

  const dir = process.env.FLASH_GO_LONG_LAYOUT_AUDIT
  if (dir) await writeFile(join(dir, 'specialized-findings.json'), JSON.stringify(findings, null, 2))
  expect(findings).toEqual([])
})
