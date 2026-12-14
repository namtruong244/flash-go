import { test, expect, type APIRequestContext } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { crc32, inflateRawSync } from 'node:zlib'

// Drive the real HTTP handlers through Vite. These tests never mock browser
// responses, use a real access token, or interact with a configured account.
test.beforeEach(async ({ request, baseURL }) => {
  expect(baseURL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
  const status = await request.get('/v1/demo/status', { maxRedirects: 0 })
  expect(status.status()).toBe(200)
  expect(await status.json()).toMatchObject({
    seeded: true,
    data: 'in-memory',
    providers: 'fixtures',
    browserKey: expect.any(String),
  })
  // Keep these intraday journeys off the live 04:00 rollover. A separate
  // deterministic Go test exercises both sides of that boundary.
  if (new Date().getUTCHours() === 20) await api(request).send('PATCH', '/me', 200, { timezone: 'UTC' })
})

type Body = Record<string, unknown>
function api(request: APIRequestContext) {
  async function send(method: string, path: string, status: number, data?: Body, key?: string) {
    const res = await request.fetch('/v1' + path, {
      method,
      data,
      maxRedirects: 0,
      headers: { Authorization: 'Bearer dev', ...(key ? { 'Idempotency-Key': key } : {}) },
    })
    expect(res.status(), method + ' ' + path).toBe(status)
    const result = await res.json()
    if (status >= 400)
      expect(result).toMatchObject({ code: expect.any(String), message: expect.any(String) })
    return result
  }
  return {
    send,
    get: (p: string) => send('GET', p, 200),
    post: (p: string, body?: Body) => send('POST', p, 200, body),
    create: (p: string, body: Body) => send('POST', p, 201, body),
    deck: async () => {
      const d = await send('POST', '/decks', 201, {
        name: 'Business QA ' + randomUUID().slice(0, 8),
        defaultNoteTypeId: 'basic',
        fsrsPresetId: 'everyday',
      })
      expect(d).toMatchObject({
        deckId: expect.any(String),
        status: 'active',
        cardCount: 0,
        noteCount: 0,
      })
      return d.deckId as string
    },
    note: (deckId: string, front: string, back: string, extra: Body = {}) =>
      send('POST', '/notes', 201, { deckId, noteTypeId: 'basic', fields: { front, back, ...extra } }),
    start: (deckId: string, count: number) =>
      send('POST', '/study/sessions', 201, {
        deckId,
        mode: 'deck_review',
        newLimit: count,
        reviewLimit: 0,
      }),
  }
}

// Read the small local ZIP in memory. Inspect every central-directory entry
// and verify its size and CRC, rather than accepting a plausible filename.
function archive(url: string) {
  expect(url.startsWith('data:application/zip;base64,')).toBe(true)
  const zip = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
  const end = zip.lastIndexOf(Buffer.from('504b0506', 'hex'))
  expect(end).toBeGreaterThan(0)
  const files = new Map<string, Buffer>()
  let index = zip.readUInt32LE(end + 16)
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    expect(zip.readUInt32LE(index)).toBe(0x02014b50)
    const nameLength = zip.readUInt16LE(index + 28)
    const name = zip.toString('utf8', index + 46, index + 46 + nameLength)
    expect(name).not.toMatch(/(^\/|\\|\.\.\/)/)
    expect(files.has(name)).toBe(false)
    const offset = zip.readUInt32LE(index + 42)
    expect(zip.readUInt32LE(offset)).toBe(0x04034b50)
    const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28)
    const content = zip.subarray(start, start + zip.readUInt32LE(index + 20))
    const method = zip.readUInt16LE(index + 10)
    expect([0, 8]).toContain(method)
    const bytes = method === 8 ? inflateRawSync(content, { maxOutputLength: 16 << 20 }) : content
    expect(bytes.length).toBe(zip.readUInt32LE(index + 24))
    expect(crc32(bytes)).toBe(zip.readUInt32LE(index + 16))
    files.set(name, bytes)
    index += 46 + nameLength + zip.readUInt16LE(index + 30) + zip.readUInt16LE(index + 32)
  }
  expect(index).toBe(end)
  return files
}

test('business: demo identity, setup and validation failures do not mutate the profile', async ({
  request,
}) => {
  const { get, send } = api(request)
  expect((await request.get('/v1/me')).status()).toBe(401)
  const profile = await get('/me')
  expect(profile).toMatchObject({ onboardingCompleted: true, userId: 'dev' })
  expect(profile.email).toMatch(/@example\.test$/)
  for (const change of [
    { timezone: 'Mars/Olympus' },
    { dailyGoalMinutes: 0 },
    { dailyGoalMinutes: 241 },
    { reminderTime: '25:01' },
    { displayName: '  ' },
    { aiProvider: 'unknown' },
  ]) {
    await send('PATCH', '/me', 400, change)
  }
  expect(await get('/me')).toEqual(profile)
  const summary = await get('/progress/summary?range=7d')
  expect(summary.dailyBars).toHaveLength(7)
  expect((await get('/progress/upcoming')).days).toHaveLength(14)
  await send('GET', '/progress/summary?range=0d', 400)
  await send('GET', '/progress/upcoming?days=31', 400)
})

test('business: keyboard review survives reload, undo restores FSRS and the persisted cursor', async ({
  page,
  request,
}) => {
  const { deck, note, start, get, send } = api(request)
  const deckId = await deck()
  await note(deckId, 'cerulean', 'a shade of blue')
  await note(deckId, 'umber', 'a shade of brown')
  const session = await start(deckId, 2)
  const first = session.cards[0]
  const notePath = '/notes/' + first.noteId
  const before = (await get(notePath)).cards[0].fsrs
  const path = '/study/sessions/' + session.sessionId
  const history = '/progress/history?deckId=' + deckId
  await page.goto('/review/' + session.sessionId)
  await expect(page.getByText('0 of 2 reviewed')).toBeVisible()
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Back to question' })).toBeVisible()
  const saved = page.waitForResponse(
    (r) => r.url().endsWith(path + '/reviews') && r.request().method() === 'POST',
  )
  await page.keyboard.press('1')
  expect((await saved).status()).toBe(200)
  await page.reload()
  await expect(page.getByText('1 rating · 2 cards left')).toBeVisible()
  const rows = (await get(history)).reviews
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ cardId: first.cardId, rating: 'again', prevFsrs: before })
  expect((await get(notePath)).cards[0].fsrs).toEqual(rows[0].nextFsrs)
  const undone = page.waitForResponse((r) => r.url().endsWith(path + '/undo'))
  await page.keyboard.press('Control+z')
  expect((await undone).status()).toBe(200)
  await page.reload()
  await expect(page.getByText('0 of 2 reviewed')).toBeVisible()
  expect((await get(notePath)).cards[0].fsrs).toEqual(before)
  expect((await get(history)).reviews).toEqual([])
  expect((await get('/progress/difficult?deckId=' + deckId)).cards).toEqual([])
  await send('POST', path + '/undo', 409)
  const replay = await send('POST', path + '/reviews', 200, {
    reviewEventId: rows[0].reviewEventId,
    cardId: first.cardId,
    rating: 'again',
    durationMs: rows[0].durationMs,
  })
  expect(replay).toMatchObject({ deduplicated: true, currentIndex: 0, reviewedCount: 0 })
  expect((await get(history)).reviews).toEqual([])
  await page.keyboard.press('b')
  await expect(page.getByRole('button', { name: 'Bookmark' })).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Bookmark' })).toHaveAttribute('aria-pressed', 'true')
  // Finish this isolated queue, leaving no resumable session for other suites.
  for (const card of session.cards) {
    await send('POST', path + '/reviews', 200, {
      cardId: card.cardId,
      rating: 'easy',
      durationMs: 1000,
      reviewEventId: randomUUID(),
    })
  }
  await page.reload()
  await expect(page.getByText('How you rated the cards')).toBeVisible()
})

test('business: rating boundaries, replay, pause and history use the learner’s calendar', async ({
  request,
}) => {
  const { deck, note, start, get, post, send } = api(request)
  const currentZone = (await get('/me')).timezone
  const zone = new Date().getUTCHours() === 13 ? 'Asia/Ho_Chi_Minh' : 'Pacific/Kiritimati'
  const deckId = await deck()
  await note(deckId, 'starlight', 'light from stars')
  await note(deckId, 'moonlight', 'light from the moon')
  try {
    await send('PATCH', '/me', 200, { timezone: zone })
    const s = await start(deckId, 2)
    const path = '/study/sessions/' + s.sessionId
    const event = {
      cardId: s.cards[0].cardId,
      reviewEventId: randomUUID(),
      rating: 'easy',
      durationMs: 600000,
    }
    await send('POST', path + '/reviews', 409, { ...event, cardId: s.cards[1].cardId })
    for (const durationMs of [-1, 0.5, 600001])
      await send('POST', path + '/reviews', 400, { ...event, durationMs })
    expect((await get(path)).currentIndex).toBe(0)
    expect(await post(path + '/reviews', event)).toMatchObject({ currentIndex: 1, deduplicated: false })
    expect(await post(path + '/reviews', event)).toMatchObject({ currentIndex: 1, deduplicated: true })
    await send('POST', path + '/reviews', 409, { ...event, rating: 'hard' })
    await send('POST', path + '/pause', 400, { studyTimeMs: -1 })
    await post(path + '/pause', { studyTimeMs: 2000 })
    const second = {
      ...event,
      reviewEventId: randomUUID(),
      cardId: s.cards[1].cardId,
      rating: 'again',
      durationMs: 0,
    }
    await send('POST', path + '/reviews', 409, second)
    expect(await get(path)).toMatchObject({ currentIndex: 1, studyTimeMs: 600000, status: 'active' })
    const failed = await post(path + '/reviews', second)
    expect(failed).toMatchObject({
      completed: false,
      sessionSummary: null,
      requeueCard: { cardId: second.cardId, cardEventId: second.reviewEventId },
    })
    expect(
      await post(path + '/reviews', {
        ...second,
        reviewEventId: randomUUID(),
        rating: 'easy',
        expectedCardEventId: second.reviewEventId,
      }),
    ).toMatchObject({
      completed: true,
      sessionSummary: {
        recallRatio: 2 / 3,
        studyTimeMs: 600000,
        totalCards: 2,
        reviewedCount: 3,
        ratingCounts: { again: 1, easy: 2, good: 0, hard: 0 },
      },
    })
    await send('POST', path + '/undo', 409)
    const h = '/progress/history?deckId=' + deckId
    const rows = (await get(h)).reviews
    expect(rows).toHaveLength(3)
    const formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: zone })
    for (const row of rows) {
      expect(row.localDate).toBe(formatter.format(new Date(row.reviewedAt)))
      expect(Date.parse(row.nextFsrs.due)).toBeGreaterThan(Date.parse(row.reviewedAt))
    }
    expect(await get('/progress/summary?deckId=' + deckId)).toMatchObject({
      reviews: 3,
      recallRatePercent: 67,
      studyTimeMinutes: 10,
      againCount: 1,
    })
    await send('PATCH', '/me', 200, { timezone: 'Pacific/Honolulu' })
    expect((await get(h)).reviews).toEqual(rows)
    expect((await get(h + '&date=' + rows[0].localDate)).reviews).toContainEqual(rows[0])
  } finally {
    await send('PATCH', '/me', 200, { timezone: currentZone })
  }
})

test('business: CSV detects one duplicate and two errors, retries once, TSV preserves UTF-8', async ({
  request,
}) => {
  const { get, send, post, note, deck } = api(request)
  const deckId = await deck()
  await note(deckId, 'Cà phê', 'coffee')
  const input = {
    deckId,
    noteTypeId: 'basic',
    filename: 'qa.csv',
    delimiter: 'auto',
    content: 'Front,Back\r\nCà phê,repeat\r\n橋,"bridge, crossing"\r\n,unknown\r\nIncomplete,\r\n',
  }
  const preview = await post('/imports/preview', input)
  expect(preview).toMatchObject({
    newNoteCount: 1,
    duplicateCount: 1,
    duplicateSamples: ['Cà phê'],
    suggestedMapping: { Front: 'front', Back: 'back' },
    invalidRows: [
      { rowNumber: 4, missingField: 'Front' },
      { rowNumber: 5, missingField: 'Back' },
    ],
  })
  const key = randomUUID()
  const body = {
    ...input,
    columnMapping: preview.suggestedMapping,
    skipDuplicates: true,
    skipInvalidRows: false,
  }
  const commit = '/imports/commit'
  await send('POST', commit, 400, body, key)
  const notes = '/notes?deckId=' + deckId
  expect((await get(notes)).totalMatching).toBe(1)
  body.skipInvalidRows = true
  const summary = await send('POST', commit, 201, body, key)
  expect(summary).toEqual({
    addedNotes: 1,
    addedCards: 1,
    skippedDuplicates: ['Cà phê'],
    skippedInvalidRows: 2,
  })
  expect(await send('POST', commit, 201, body, key)).toEqual(summary)
  await send('POST', commit, 409, { ...body, skipDuplicates: false }, key)
  expect((await get(notes)).totalMatching).toBe(2)
  const tsv = { ...input, filename: 'qa.tsv', content: 'Front\tBack\nお茶\tTrà xanh\n' }
  const valid = await post('/imports/preview', tsv)
  expect(valid).toMatchObject({ newNoteCount: 1, duplicateCount: 0, invalidRows: [] })
  expect(
    await send('POST', commit, 201, { ...tsv, columnMapping: valid.suggestedMapping }, randomUUID()),
  ).toMatchObject({ addedNotes: 1, addedCards: 1 })
  const exported = await post('/decks/' + deckId + '/export', {
    format: 'csv_utf8',
    includeMedia: false,
  })
  expect(exported.downloadUrl.startsWith('data:text/csv;base64,')).toBe(true)
  const csv = Buffer.from(exported.downloadUrl.split(',')[1], 'base64').toString('utf8')
  expect(csv).toContain('橋,"bridge, crossing"')
  expect(csv).toContain('お茶,Trà xanh')
  expect(csv).toContain('Cà phê,coffee')
  expect(csv).not.toMatch(/repeat|unknown|Incomplete/)
  await post('/decks/' + deckId + '/archive')
})

test('business: editing keeps card identity; Unicode search, archive and nested Trash preserve progress', async ({
  request,
  page,
}) => {
  const { get, send, post, note, deck, start } = api(request)
  const deckId = await deck()
  const deckPath = '/decks/' + deckId
  const notes = '/notes?deckId=' + deckId
  const original = await note(deckId, 'Cà phê', 'coffee')
  const path = '/notes/' + original.noteId
  const body = {
    deckId,
    noteTypeId: 'basic',
    fields: { front: 'Cà phê sữa', back: 'Coffee with milk' },
    tags: [' coffee ', 'coffee', 'sữa'],
  }
  await send('PUT', path, 400, { ...body, fields: { front: '   ', back: 'unknown' } })
  expect((await get(path)).fields).toEqual(original.fields)
  const studied = await start(deckId, 1)
  const cardId = studied.cards[0].cardId
  await post('/study/sessions/' + studied.sessionId + '/reviews', {
    reviewEventId: randomUUID(),
    cardId,
    rating: 'easy',
    durationMs: 2900,
  })
  const snapshot = (await get(path)).cards[0]
  expect(snapshot.fsrs.reps).toBe(1)
  const edited = await send('PUT', path, 200, body)
  expect(edited.tags).toEqual(['coffee', 'sữa'])
  expect(edited.cards[0]).toMatchObject({ cardId, fsrs: snapshot.fsrs })
  const query = encodeURIComponent('CÀ PHÊ')
  expect((await get(notes + '&tag=coffee&q=' + query)).notes).toMatchObject([
    { primaryText: body.fields.front, secondaryText: body.fields.back },
  ])
  expect((await get(notes + '&tag=absent&q=' + query)).totalMatching).toBe(0)
  await page.goto('/notes?deck=' + deckId)
  const row = page.getByLabel('Select Cà phê sữa', { exact: true })
  await expect(row).toBeVisible()
  const search = page.getByLabel('Search notes')
  await search.fill('missing-word')
  await expect(row).toHaveCount(0)
  await search.fill('CÀ PHÊ')
  await expect(row).toBeVisible()
  await page.reload()
  await expect(row).toBeVisible()
  await post(deckPath + '/archive')
  expect(await get(deckPath)).toMatchObject({ status: 'archived', newTodayCount: 0, dueTodayCount: 0 })
  await send('POST', deckPath + '/archive', 409)
  await send('POST', '/study/sessions', 400, { deckId, mode: 'deck_review' })
  await post(deckPath + '/restore')
  // A stale tab must not mutate a child after another tab trashes its deck.
  await send('DELETE', deckPath, 200)
  expect((await get(notes)).totalMatching).toBe(0)
  await send('GET', path, 404)
  await send('PUT', path, 404, body)
  await send('DELETE', path, 404)
  await send('POST', '/notes/bulk', 404, { noteIds: [original.noteId], deleteToTrash: true })
  await post('/trash/deck/' + deckId + '/restore')
  expect((await get(path)).cards[0]).toMatchObject({ cardId, fsrs: snapshot.fsrs })
  await send('DELETE', path, 200)
  await send('DELETE', deckPath, 200)
  expect((await get('/trash')).items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ entityType: 'deck', id: deckId, daysRemaining: 30 }),
      expect.objectContaining({ entityType: 'note', id: original.noteId, daysRemaining: 30 }),
    ]),
  )
  await send('POST', '/trash/note/' + original.noteId + '/restore', 409)
  await send('GET', path, 404)
  await post('/trash/deck/' + deckId + '/restore')
  expect((await get(notes)).totalMatching).toBe(0)
  await post('/trash/note/' + original.noteId + '/restore')
  expect((await get(path)).cards[0]).toMatchObject({ cardId, fsrs: snapshot.fsrs })
  expect((await get('/progress/history?deckId=' + deckId)).reviews).toMatchObject([
    { cardId, rating: 'easy' },
  ])
})

test('business: staged media validates bytes and metadata, immutable after publication and included in ZIP', async ({
  request,
  baseURL,
  page,
}) => {
  const { get, send, post, note, deck } = api(request)
  const deckId = await deck()
  const photos = await get('/media/search/images?q=bird')
  const original = new URL(photos.results[0].fullUrl)
  expect(original.origin).toBe(baseURL)
  const source = await request.get(original.href, { maxRedirects: 0 })
  expect(source.status()).toBe(200)
  const image = await source.body()
  expect(image.readUInt16BE(0)).toBe(0xffd8)
  const mimeType = source.headers()['content-type'].split(';')[0]
  expect(mimeType).toBe('image/jpeg')
  expect(original.pathname).toMatch(/\.jpg$/)
  const data = {
    kind: 'image',
    filename: 'sample.jpg',
    mimeType,
    source: 'upload',
    sizeBytes: image.length,
  }
  for (const override of [
    { sizeBytes: 0 },
    { sizeBytes: 5 * 1024 * 1024 + 1 },
    { mimeType: 'audio/mpeg' },
    { filename: '../sample.jpg' },
  ]) {
    await send('POST', '/media/presign', 400, { ...data, ...override })
  }
  const asset = await post('/media/presign', data)
  const finish = '/media/' + asset.mediaId + '/complete'
  const url = '/v1/demo/media/' + asset.mediaId
  expect(asset.uploadUrl).toBe(baseURL + url)
  expect(asset.publicUrl).toBe(baseURL + url)
  const upload = async (bytes: Buffer, mime = mimeType) =>
    (
      await request.put(url, { data: bytes, headers: { 'Content-Type': mime }, maxRedirects: 0 })
    ).status()
  expect(await upload(image, 'audio/mpeg')).toBe(400)
  expect(await upload(image.subarray(0, -1))).toBe(400)
  expect(await upload(Buffer.alloc(image.length))).toBe(400)
  await send('POST', finish, 400, {})
  expect(await upload(image)).toBe(204)
  expect((await request.get(url)).status()).toBe(404)
  await send('POST', finish, 400, { audioMeta: { accent: 'us' } })
  await send('POST', finish, 400, { cropMeta: { x: 0.9, y: 0, width: 0.3, height: 1 } })
  const complete = await post(finish, {})
  expect(complete).toMatchObject({
    complete: true,
    mediaId: asset.mediaId,
    sizeBytes: image.length,
    mimeType,
    filename: data.filename,
  })
  expect(complete).not.toHaveProperty('objectKey')
  expect(await post(finish, {})).toEqual(complete)
  expect(await upload(image)).toBe(404)
  const published = await request.get(url, { maxRedirects: 0 })
  expect(published.status()).toBe(200)
  expect(published.headers()['content-type']).toBe(mimeType)
  expect((await published.body()).equals(image)).toBe(true)
  const cropMeta = { x: 0, y: 0, width: 0.5, height: 0.5 }
  const cropped = await send('POST', '/media/search/images/import', 201, {
    sourceUrl: original.href,
    filename: 'cropped.jpg',
    cropMeta,
  })
  expect(cropped).toMatchObject({
    kind: 'image',
    filename: 'cropped.jpg',
    mimeType: 'image/jpeg',
    cropMeta,
    complete: true,
  })
  expect(cropped.publicUrl).toBe(baseURL + '/v1/demo/media/' + cropped.mediaId)
  // Verify actual pixels, not just a persisted crop rectangle.
  await page.goto('/v1/demo/status')
  const [full, half] = await page.evaluate(
    async (urls) =>
      Promise.all(
        urls.map(async (url: string) => {
          const file = await fetch(url, { redirect: 'error' })
          const bitmap = await createImageBitmap(await file.blob())
          const size = { width: bitmap.width, height: bitmap.height }
          bitmap.close()
          return size
        }),
      ),
    [original.href, cropped.publicUrl],
  )
  expect(half).toEqual({ width: Math.ceil(full.width / 2), height: Math.ceil(full.height / 2) })
  const results = await get('/media/search/audio?q=bird&lang=en')
  const clip = results.results[0]
  expect(clip.previewUrl).toBe(baseURL + '/v1/demo/audio')
  const body = { sourceUrl: clip.previewUrl, filename: 'sample.wav', accent: clip.accent, ipa: clip.ipa }
  await send('POST', '/media/search/audio/import', 400, {
    ...body,
    sourceUrl: 'https://example.invalid/audio.wav',
  })
  const sound = await send('POST', '/media/search/audio/import', 201, body)
  expect(sound).toMatchObject({ kind: 'audio', mimeType: 'audio/wav', complete: true })
  await note(deckId, 'Hummingbird', 'small bird', { image: asset.mediaId, audio: sound.mediaId })
  const download = await post('/decks/' + deckId + '/export', { format: 'csv_utf8', includeMedia: true })
  const files = archive(download.downloadUrl)
  const photo = 'media/' + asset.mediaId + '.jpg'
  const wav = 'media/' + sound.mediaId + '.wav'
  expect(files.size).toBe(3)
  expect(files.get(photo)?.equals(image)).toBe(true)
  expect(files.get(wav)?.toString('ascii', 0, 4)).toBe('RIFF')
  const csv = files.get(download.filename.replace(/\.zip$/, '.csv'))?.toString()
  expect(csv).toContain(photo)
  expect(csv).toContain(wav)
  await post('/decks/' + deckId + '/archive')
})

test('business: provider preference is local; portable backup excludes secrets and device credentials', async ({
  request,
}) => {
  const { get, send, post } = api(request)
  const prior = await get('/me')
  expect(prior.geminiKeyConfigured).toBe(false)
  const synthetic = 'TEST-ONLY-' + randomUUID()
  try {
    const saved = await send('PATCH', '/me', 200, { aiProvider: 'gemini_byok', geminiApiKey: synthetic })
    expect(saved).toMatchObject({ aiProvider: 'gemini_byok', geminiKeyConfigured: true })
    expect(saved.geminiKeyHint).toContain(synthetic.slice(-4))
    for (const value of [saved, await get('/me')]) {
      expect(JSON.stringify(value)).not.toContain(synthetic)
      expect(value).not.toHaveProperty('encryptedGeminiKey')
      expect(value).not.toHaveProperty('geminiApiKey')
    }
    const body = { passage: 'The bird {{c1::landed}}.', answer: 'landed', gapIndex: 1, count: 3 }
    for (const provider of ['gemini_byok', 'workers_ai']) {
      const sample = await post(
        '/ai/cloze-choices',
        provider === 'workers_ai' ? { ...body, providerOverride: provider } : body,
      )
      expect(sample.providerUsed).toBe(provider)
      expect(sample.suggestions).toHaveLength(3)
      expect(sample.suggestions).not.toContainEqual(expect.objectContaining({ text: 'landed' }))
      expect(sample.excludedNote).toMatch(/no AI service/i)
    }
    await send('POST', '/ai/cloze-choices', 400, { ...body, providerOverride: 'invalid' })
    const download = await post('/account/backup')
    expect(download.filename).toBe('flash-go-account.zip')
    const files = archive(download.downloadUrl)
    const raw = files.get('account.json')!.toString('utf8')
    expect(raw).not.toContain(synthetic)
    expect(raw).not.toMatch(
      /"(?:encryptedGeminiKey|geminiApiKey|accessToken|refreshToken|deviceSessionId|tokenFamily|idToken)"\s*:/,
    )
    const account = JSON.parse(raw)
    for (const key of ['profile', 'deck', 'noteType', 'note', 'card', 'preset', 'review', 'media']) {
      expect(Array.isArray(account[key])).toBe(true)
      expect(account[key].length).toBeGreaterThan(0)
    }
    expect(account.deck).toContainEqual(expect.objectContaining({ status: 'archived' }))
    for (const item of account.media) {
      if (!item.complete) continue
      const prefix = 'media/' + item.mediaId + '.'
      const names = [...files.keys()].filter((name) => name.startsWith(prefix))
      expect(names).toHaveLength(1)
      const bytes = files.get(names[0])!
      expect(bytes.length).toBe(item.sizeBytes)
      if (bytes.readUInt16BE(0) === 0xffd8) {
        expect(item.mimeType).toBe('image/jpeg')
        expect(item.filename).toMatch(/\.jpe?g$/i)
        expect(names[0]).toBe(prefix + 'jpg')
      }
    }
  } finally {
    const cleared = await send('PATCH', '/me', 200, { geminiApiKey: null, aiProvider: prior.aiProvider })
    expect(cleared).toMatchObject({ geminiKeyConfigured: false, geminiKeyHint: null })
  }
})

test('business: bulk edits preflight all notes, move every sibling and suspend the study queue', async ({
  request,
}) => {
  const { deck, note, create, get, send, post } = api(request)
  const source = await deck(),
    target = await deck()
  const first = await create('/notes', {
    deckId: source,
    noteTypeId: 'basic_reversed',
    fields: { front: '取る', back: 'take' },
  })
  const second = await note(source, '書く', 'write')
  expect(first.cards).toHaveLength(2)
  const path = '/notes/bulk'
  const body = {
    noteIds: [first.noteId, second.noteId, first.noteId],
    moveToDeckId: target,
    addTags: ['verb'],
    suspend: true,
  }
  await send('POST', path, 404, { ...body, noteIds: [first.noteId, 'missing-qa-note'] }, randomUUID())
  expect((await get('/decks/' + source)).cardCount).toBe(3)
  expect((await get('/decks/' + target)).cardCount).toBe(0)
  const key = randomUUID()
  for (let i = 0; i < 2; i++)
    expect(await send('POST', path, 200, body, key)).toMatchObject({
      affectedNotes: 2,
      affectedCards: 3,
    })
  await send('POST', path, 409, { ...body, suspend: false }, key)
  expect((await get('/decks/' + source)).cardCount).toBe(0)
  expect(await get('/decks/' + target)).toMatchObject({ cardCount: 3, newTodayCount: 0 })
  expect((await get('/notes?deckId=' + target + '&tag=verb')).totalMatching).toBe(2)
  await send('POST', '/study/sessions', 409, { deckId: target, mode: 'deck_review' })
  for (const n of [first, second]) {
    const current = await get('/notes/' + n.noteId)
    expect(current.cards).toHaveLength(n.cards.length)
    for (const card of n.cards) {
      expect(current.cards).toContainEqual(
        expect.objectContaining({ cardId: card.cardId, deckId: target, suspended: true }),
      )
    }
  }
  await send('POST', path, 200, { noteIds: [first.noteId, second.noteId], suspend: false }, randomUUID())
  expect((await get('/decks/' + target)).newTodayCount).toBe(3)
  await post('/decks/' + source + '/archive')
  await post('/decks/' + target + '/archive')
})

test('business: assigning a scheduling preset enforces new-card caps and validates out-of-range updates', async ({
  request,
}) => {
  const { deck, note, get, send, post } = api(request)
  const deckId = await deck()
  await note(deckId, 'morning', 'before noon')
  await note(deckId, 'afternoon', 'after noon')
  const input = {
    name: 'QA ' + randomUUID().slice(0, 8),
    desiredRetention: 0.9,
    newCardsPerDay: 0,
    maxReviewsPerDay: 10,
    relearningSteps: ['10m'],
    applyToDeckId: deckId,
  }
  const key = randomUUID()
  const saved = await send('POST', '/fsrs-presets', 201, input, key)
  expect(await send('POST', '/fsrs-presets', 201, input, key)).toEqual(saved)
  const path = '/fsrs-presets/' + saved.presetId
  for (const invalid of [
    { desiredRetention: 0.69 },
    { desiredRetention: 1 },
    { newCardsPerDay: -1 },
    { maxReviewsPerDay: 0 },
    { relearningSteps: ['0m'] },
  ]) {
    await send('PUT', path, 400, { ...input, ...invalid }, randomUUID())
  }
  expect(await get('/decks/' + deckId)).toMatchObject({ fsrsPresetId: saved.presetId, newTodayCount: 0 })
  await send('POST', '/study/sessions', 409, { mode: 'deck_review', deckId })
  const update = { ...input, newCardsPerDay: 1, applyToExistingNow: true }
  const updateKey = randomUUID()
  const result = await send('PUT', path, 200, update, updateKey)
  expect(result).toMatchObject({ newCardsPerDay: 1, rescheduledCount: 2 })
  expect(await send('PUT', path, 200, update, updateKey)).toEqual(result)
  await send('PUT', path, 409, { ...update, newCardsPerDay: 2 }, updateKey)
  const options = { mode: 'deck_review', deckId }
  const s = await send('POST', '/study/sessions', 201, options)
  expect(s.cards).toHaveLength(1)
  await post('/study/sessions/' + s.sessionId + '/reviews', {
    reviewEventId: randomUUID(),
    cardId: s.cards[0].cardId,
    rating: 'easy',
    durationMs: 1,
  })
  expect((await get('/decks/' + deckId)).newTodayCount).toBe(0)
  await send('POST', '/study/sessions', 409, options)
  await post('/decks/' + deckId + '/archive')
})

test('business: all Again rotates the same cards through reload, pause and undo before completion', async ({
  page,
  request,
}) => {
  const { deck, note, start, get } = api(request)
  const deckId = await deck()
  await note(deckId, 'first failed word', 'first meaning')
  await note(deckId, 'second failed word', 'second meaning')
  const s = await start(deckId, 2)
  const path = '/study/sessions/' + s.sessionId
  await page.goto('/review/' + s.sessionId)
  async function grade(slot: number, rating: 'again' | 'good', interval?: string) {
    await expect(page.locator('.review h1')).toHaveText(s.cards[slot].fields.front)
    await page.getByRole('button', { name: 'Show answer' }).click()
    if (interval) await expect(page.locator('button.again')).toContainText(interval)
    const saved = page.waitForResponse((r) => r.url().endsWith(path + '/reviews'))
    await page.locator('button.' + rating).click()
    const response = await saved
    expect(response.status()).toBe(200)
    return response.json()
  }
  await grade(0, 'again', '1 min')
  expect((await grade(1, 'again', '1 min')).completed).toBe(false)
  await expect(page.getByText('How you rated the cards')).toHaveCount(0)
  await expect(page.locator('.review h1')).toHaveText(s.cards[0].fields.front)
  await page.getByRole('button', { name: 'Pause' }).click()
  await page.getByRole('button', { name: 'Finish later' }).click()
  await page.waitForURL((url) => url.pathname === '/')
  await page.reload()
  await expect(page.getByText('2 ratings · 2 cards left')).toBeVisible()
  await page.getByRole('button', { name: 'Resume study' }).click()
  expect((await grade(0, 'again', '1 min')).completed).toBe(false)
  await page.reload()
  await expect(page.locator('.review h1')).toHaveText(s.cards[1].fields.front)
  await page.getByRole('button', { name: 'Undo last rating' }).click()
  await expect(page.locator('.review h1')).toHaveText(s.cards[0].fields.front)
  expect((await grade(0, 'good', '1 min')).completed).toBe(false)
  expect((await grade(1, 'good')).completed).toBe(false)
  expect((await grade(0, 'good')).completed).toBe(false)
  const final = await grade(1, 'good')
  expect(final).toMatchObject({
    completed: true,
    requeueCard: null,
    sessionSummary: {
      totalCards: 2,
      reviewedCount: 6,
      recalled: 4,
      recallRatio: 4 / 6,
      ratingCounts: { again: 2, good: 4, hard: 0, easy: 0 },
      againCardIds: [s.cards[0].cardId, s.cards[1].cardId],
    },
  })
  await expect(page.getByRole('heading', { name: 'That’s all 2 cards.' })).toBeVisible()
  await expect(page.getByText('4 / 6')).toBeVisible()
  await page.reload()
  await expect(page.getByText('How you rated the cards')).toBeVisible()
  expect((await get('/progress/history?deckId=' + deckId)).reviews).toHaveLength(6)
  for (const card of s.cards) {
    expect((await get('/notes/' + card.noteId)).cards[0].fsrs).toMatchObject({
      state: 'review',
      reps: 3,
      lapses: 0,
    })
  }
})

test('business: singleton Again shows the next question before ACK, survives a lost ACK and blocks stale grades', async ({
  page,
  request,
  context,
}) => {
  const { deck, note, start, get } = api(request)
  const deckId = await deck()
  await note(deckId, 'one more time', 'once again')
  const s = await start(deckId, 1)
  const other = await context.newPage()
  const path = '/study/sessions/' + s.sessionId
  for (const tab of [page, other]) {
    await tab.goto('/review/' + s.sessionId)
    await tab.getByRole('button', { name: 'Show answer' }).click()
    await expect(tab.locator('button.again')).toContainText('1 min')
  }
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  const submitted: string[] = []
  page.on('request', (r) => {
    if (r.url().endsWith(path + '/reviews')) submitted.push(r.postDataJSON().reviewEventId)
  })
  await page.route(
    '**/reviews',
    async (route) => {
      await hold
      const accepted = await route.fetch()
      expect(accepted.status()).toBe(200)
      await route.abort('failed')
    },
    { times: 1 },
  )
  try {
    await page.keyboard.press('1')
    await expect(page.getByText('1 rating · 1 card left')).toBeVisible()
    await page.getByRole('button', { name: 'Show answer' }).click()
    await expect(page.getByText('Updating intervals…')).toBeVisible()
    await expect(page.locator('button.again')).toBeDisabled()
    await page.keyboard.press('1')
    expect(submitted).toHaveLength(1)
  } finally {
    release()
  }
  await expect(page.getByText('Reconnect and sync to rate this retry.')).toBeVisible()
  const replay = page.waitForResponse((r) => r.url().endsWith(path + '/reviews'))
  await page.reload()
  expect(await (await replay).json()).toMatchObject({
    deduplicated: true,
    reviewedCount: 1,
    completed: false,
    requeueCard: { cardId: s.cards[0].cardId },
  })
  expect(submitted).toHaveLength(2)
  expect(submitted[0]).toBe(submitted[1])
  await expect(page.getByText('1 rating · 1 card left')).toBeVisible()
  const stale = other.waitForResponse((r) => r.url().endsWith(path + '/reviews'))
  await other.keyboard.press('4')
  expect((await stale).status()).toBe(409)
  await other.getByRole('button', { name: 'Discard conflicting rating and reload' }).click()
  await expect(other.getByText('1 rating · 1 card left')).toBeVisible()
  await other.close()
  for (const grade of ['again', 'good', 'good']) {
    await page.getByRole('button', { name: 'Show answer' }).click()
    await expect(page.locator('button.again')).toContainText('1 min')
    await page.locator('button.' + grade).click()
  }
  await expect(page.getByText('How you rated the cards')).toBeVisible()
  await expect(page.getByText('2 / 4')).toBeVisible()
  expect((await get('/progress/history?deckId=' + deckId)).reviews).toHaveLength(4)
})

test('business: first Hard stays in learning; timed steps advance, repeat and graduate', async ({
  page,
  request,
}) => {
  const { deck, note, start, get } = api(request)
  const deckId = await deck()
  await note(deckId, 'stay the course', 'continue')
  const s = await start(deckId, 1)
  const path = '/study/sessions/' + s.sessionId
  const first = s.cards[0]
  expect(first.intervalPreviews.hard.days * 86400).toBeCloseTo(330)
  expect(first.requeueRatings).toEqual(['again', 'hard', 'good'])
  await page.goto('/review/' + s.sessionId)
  for (const [index, grade] of ['hard', 'good', 'hard', 'good'].entries()) {
    await page.getByRole('button', { name: 'Show answer' }).click()
    await expect(page.locator('button.hard')).toContainText(index < 2 ? '6 min' : '10 min')
    const ack = page.waitForResponse((r) => r.url().endsWith(path + '/reviews'))
    await page.locator('button.' + grade).click()
    const response = await ack
    expect(response.status()).toBe(200)
    const result = await response.json()
    expect(result.completed).toBe(index === 3)
    expect(result.orderedCardIds).toEqual([first.cardId])
    if (index === 3) {
      expect(result.sessionSummary).toMatchObject({
        totalCards: 1,
        reviewedCount: 4,
        againCardIds: [],
        ratingCounts: { again: 0, hard: 2, good: 2, easy: 0 },
      })
    } else {
      expect(result.requeueCard.cardId).toBe(first.cardId)
      const state = (await get('/notes/' + first.noteId)).cards[0].fsrs
      expect(state).toMatchObject({
        state: 'learning',
        step: index === 0 ? 0 : 1,
        reps: index + 1,
        lapses: 0,
      })
      if (index === 0) await page.reload()
    }
  }
  await expect(page.getByText('How you rated the cards')).toBeVisible()
  expect((await get('/notes/' + first.noteId)).cards[0].fsrs).toMatchObject({
    state: 'review',
    reps: 4,
    lapses: 0,
  })
})

test('business: an earlier Again outranks an older Good after the main queue drains', async ({
  page,
  request,
}) => {
  const { deck, note, start, get } = api(request)
  const deckId = await deck()
  for (const prompt of ['east', 'west', 'north']) await note(deckId, prompt, 'direction')
  const session = await start(deckId, 3)
  const path = '/study/sessions/' + session.sessionId
  await page.goto('/review/' + session.sessionId)
  for (const [idx, grade] of ['good', 'again', 'easy'].entries()) {
    await expect(page.locator('.review h1')).toHaveText(session.cards[idx].fields.front)
    await page.getByRole('button', { name: 'Show answer' }).click()
    const ack = page.waitForResponse((r) => r.url().endsWith(path + '/reviews'))
    await page.locator('button.' + grade).click()
    expect((await ack).status()).toBe(200)
  }
  // Good (10 min) was entered first but must not mask Again (1 min).
  await expect(page.locator('.review h1')).toHaveText(session.cards[1].fields.front)
  await page.reload()
  for (const i of [1, 0]) {
    await expect(page.locator('.review h1')).toHaveText(session.cards[i].fields.front)
    await page.getByRole('button', { name: 'Show answer' }).click()
    await page.locator('button.easy').click()
  }
  await expect(page.getByText('How you rated the cards')).toBeVisible()
  expect((await get(path)).sessionSummary).toMatchObject({
    totalCards: 3,
    reviewedCount: 5,
    againCardIds: [session.cards[1].cardId],
  })
})
