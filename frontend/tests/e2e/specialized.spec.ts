import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { Session, Note } from '../../src/api/models'

// The local API owns all notes, decks, scheduling, account settings, key
// encryption and exports. Only the remote AI, media discovery and signed
// microphone upload are fixtures. No real permission prompt or provider key.
test('C + F: author and study four specialized kinds; assist, record, and export', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const link = (name: string) => page.getByRole('link', { name, exact: true })
  const label = (name: string) => page.getByLabel(name, { exact: true })
  const modal = page.getByRole('dialog')
  const failures: string[] = []
  page.on('pageerror', (e) => failures.push(e.message))
  await page.goto('/')
  await button('Continue locally').click()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByText('Your name', { exact: true }).or(link('Decks'))).toBeVisible()
  if (await label('Your name').isVisible()) {
    await label('Your name').fill('Minh')
    await button('Continue').click()
    await button('Add deck and start').click()
  }
  await link('Settings').click()
  await link('FSRS scheduling').click()
  await label('New cards / day').fill('20')
  await button('Save changes').click()
  await expect(page.getByText('Scheduling preset saved.')).toBeVisible()
  await link('Decks').click()
  await button('Create deck').click()
  await label('Deck name').fill('Practice lab')
  await modal.getByRole('button', { name: 'Create deck' }).click()
  await expect(page.getByRole('heading', { name: 'Practice lab' })).toBeVisible()
  const dest = new URL(page.url()).pathname
  const save = async (count: number) => {
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/v1/notes') && r.request().method() === 'POST'),
      page.locator('#note').getByRole('button', { name: 'Save note' }).click(),
    ])
    expect(res.ok(), await res.text()).toBe(true)
    expect((await res.json()).cards).toHaveLength(count)
    await expect(page.getByRole('heading', { name: 'Browse notes' })).toBeVisible()
  }
  const editor = async (name: string) => {
    const fromBrowser = new URL(page.url()).pathname === '/notes'
    await button('Add note').click()
    if (fromBrowser) {
      await expect(page.getByRole('heading', { name: 'Choose a note type' })).toBeVisible()
      await page.getByRole('button', { name: new RegExp('^' + name) }).click()
    } else {
      await button('Basic').click()
      await modal.getByRole('button', { name: new RegExp('^' + name) }).click()
      await expect(modal).not.toBeVisible()
    }
    await expect(page.locator('#note')).toBeVisible()
  }
  await test.step('Type answer', async () => {
    await editor('Type Answer')
    await label('Front *').fill('Move with quick wingbeats')
    await label('Back *').fill('flutter')
    await label('Test typing').fill('fluter')
    await expect(page.locator('.diff .missing').last()).toHaveText('t')
    await save(1)
  })
  await test.step('Workers AI suggestion: pin, regenerate, apply and undo', async () => {
    const glyph = (kanji: string, i: number) => ({
      kanji,
      gloss: ['self', 'turn', 'vehicle', 'white', 'move', 'wheel', 'electricity', 'convey'][i],
    })
    let calls = 0
    await page.route('**/v1/ai/kanji-distractors', async (route) => {
      const { word, pinnedKanji } = route.request().postDataJSON()
      expect(word).toBe('自転車')
      if (++calls === 2) expect(pinnedKanji).toEqual(['白'])
      await route.fulfill({
        json: {
          targets: Array.from(word as string).map(glyph),
          suggestions: Array.from('白動輪電伝').map((k, i) => ({
            ...glyph(k, i + 3),
            pinned: pinnedKanji.includes(k),
            similarityType: 'shape',
            targetIndex: i % 3,
          })),
        },
      })
    })
    await editor('Kanji Builder')
    await label('Word *').fill('自転車')
    await label('Meaning *').fill('Bicycle')
    await label('Reading').fill('じてんしゃ')
    await button('AI suggest').click()
    await button('Generate suggestions').click()
    await button('Pin 白').click()
    await button('Regenerate').click()
    await expect(button('Regenerate')).toBeEnabled()
    await expect(button('Pin 白')).toHaveAttribute('aria-pressed', 'true')
    await button('Apply distractors').click()
    await expect(label('Distractor kanji')).toHaveValue('白動輪電伝')
    await button('Undo').click()
    await expect(label('Distractor kanji')).toHaveValue('')
    await button('AI suggest').click()
    await button('Generate suggestions').click()
    await button('Apply distractors').click()
    await label('Shuffle tiles').uncheck()
    await save(1)
  })
  await test.step('Gemini BYOK masked after save; two Cloze gaps', async () => {
    await link('Settings').click()
    await link('Account').click()
    await page.locator('summary', { hasText: 'AI assist' }).click()
    const secret = 'AIza' + 'synthetic-test-only-0000'
    await page.getByRole('combobox', { name: 'AI provider' }).selectOption('gemini_byok')
    await label('Gemini API key').fill(secret)
    await button('Save changes').click()
    await expect(label('Gemini API key')).toHaveValue('')
    await expect(label('Gemini API key')).toHaveAttribute('placeholder', 'AIza...0000')
    expect(await page.content()).not.toContain(secret)
    await page.route('**/v1/ai/cloze-choices', (route) =>
      route.fulfill({
        json: {
          suggestions: ['road', 'tree', 'sky'].map((text) => ({ text, rationale: 'No water.' })),
          excludedNote: 'Ambiguous words excluded.',
        },
      }),
    )
    await page.goto(dest)
    await editor('Cloze')
    const passage = page.locator('#note textarea').first()
    await passage.fill('The kingfisher dived into the river.')
    for (const [target, hint] of [
      ['dived', 'Past tense'],
      ['river', 'A waterway'],
    ]) {
      await passage.evaluate((area: HTMLTextAreaElement, value) => {
        const i = area.value.indexOf(value)
        area.setSelectionRange(i, i + value.length)
      }, target)
      await button('Add gap').click()
      await label('Hint').fill(hint)
    }
    await button('AI choices').click()
    await button('Previous gap').click()
    await button('Next gap').click()
    await button('Generate choices').click()
    await expect(modal.getByText('No water.')).toHaveCount(3)
    await button('Apply choices').click()
    await expect(label('Choice 1')).toHaveValue('road')
    await label('Shuffle choices').uncheck()
    await save(2)
  })
  await test.step('Occlusion: attach the chosen fixture and add two callouts', async () => {
    const photo = await page.evaluate(async () => {
      const headers = {
        Authorization: 'Bearer dev',
        'X-Device-Session-Id': sessionStorage.getItem('flash-go.device')!,
      }
      const { notes } = await (await fetch('/v1/notes?noteTypeId=image_occlusion', { headers })).json()
      const note: Note = await (await fetch('/v1/notes/' + notes[0].noteId, { headers })).json()
      return note.media![0]
    })
    const presign = '**/v1/media/presign'
    const stage = '**/v1/test-occlusion-put'
    const complete = '**/v1/media/' + photo.mediaId + '/complete'
    await page.route(presign, (route) =>
      route.fulfill({
        json: { mediaId: photo.mediaId, uploadUrl: new URL('/v1/test-occlusion-put', page.url()).href },
      }),
    )
    await page.route(stage, (route) => route.fulfill({ status: 200 }))
    await page.route(complete, (route) => route.fulfill({ json: photo }))
    await editor('Image Occlusion')
    await label('Front').fill('Label this bird')
    await button('Add image').click()
    await page.getByLabel('Upload Gemini image', { exact: true }).setInputFiles({
      name: 'bird.jpg',
      mimeType: 'image/jpeg',
      buffer: await readFile(new URL('../../public/assets/generated-1.jpg', import.meta.url)),
    })
    await expect(modal.getByRole('img', { name: 'Exact cropped image for study' })).toBeVisible()
    await button('Use image').click()
    await expect(modal).not.toBeVisible()
    await page.unroute(presign)
    await page.unroute(stage)
    await page.unroute(complete)
    const image = page.locator('.pins.editable')
    const photoPreview = image.locator('img')
    await expect(photoPreview).toBeVisible()
    await photoPreview.evaluate((node) => (node as HTMLImageElement).decode())
    const { width, height } = (await image.boundingBox())!
    await image.click({ position: { x: width * 0.3, y: height * 0.41 } })
    await label('Label 1').fill('Beak')
    await image.click({ position: { x: width * 0.76, y: height * 0.27 } })
    await label('Label 2').fill('Wing')
    await expect(image.locator('b.anchor')).toHaveCount(2)
    await save(2)
  })
  await test.step('keyboard and click review, rationale, hidden labels, and correction', async () => {
    await page.goto(dest)
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/v1/study/sessions')),
      button('Start review').click(),
    ])
    const session: Session = await res.json()
    expect(session.cards).toHaveLength(6)
    for (const c of session.cards) {
      await expect(button('Bookmark')).toBeVisible()
      switch (c.noteTypeKind) {
        case 'type_answer':
          await label('Your answer').fill('fluter')
          await page.keyboard.press('Enter')
          await expect(page.locator('.diff .missing').last()).toHaveText('t')
          break
        case 'kanji_builder':
          await button('Reset').click()
          await page.keyboard.press('8')
          await button('Undo tile').click()
          await page.keyboard.press('1')
          await page.keyboard.press('2')
          await page.keyboard.press('3')
          await button('Check answer').click()
          await expect(page.getByText('Kanji answer')).toBeVisible()
          await button('Back to question').click()
          await button('Reset').click()
          await page.keyboard.press('4')
          await page.keyboard.press('2')
          await page.keyboard.press('3')
          await button('Check answer').click()
          await expect(page.getByText('Kanji correction')).toBeVisible()
          await expect(page.getByText('白 white → 自 self')).toBeVisible()
          break
        case 'cloze':
          await button('Show hint').click()
          if (c.clozePayload?.gapIndex === 1) {
            await expect(button('Past tense')).toBeVisible()
            await button('Show answer').click()
          } else {
            await expect(button('A waterway')).toBeVisible()
            await page.keyboard.press('2')
            await expect(page.getByText('No water.')).toBeVisible()
          }
          break
        case 'image_occlusion':
          await expect(page.locator('.pins .masked')).toHaveCount(1)
          await button('Show answer').click()
          await expect(page.locator('.pins .masked')).toHaveCount(0)
          break
        default:
          throw Error('Unexpected kind ' + c.noteTypeKind)
      }
      await page.locator('button.easy').click()
    }
    await expect(page.getByText('How you rated the cards')).toBeVisible()
  })
  await test.step('ZIP includes a CSV and image', async () => {
    await page.goto(dest)
    await button('More').click()
    await button('Export deck').click()
    const [zip] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()])
    const bytes = await readFile(await zip.path())
    expect(bytes.subarray(0, 2).toString()).toBe('PK')
    expect(bytes.includes(Buffer.from('.csv'))).toBe(true)
    expect(bytes.includes(Buffer.from('.jpg'))).toBe(true)
    await button('Close').click()
  })
  await test.step('audio accents and two seconds of synthetic microphone capture into signed upload fixture', async () => {
    await button('Add note').click()
    await label('Front *').fill('flutter')
    await audio(page)
  })
  expect(failures).toEqual([])
})
async function audio(page: Page) {
  const locationForTest = (path: string) => new URL(page.url()).origin + path
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.evaluate(() => {
    const context = new AudioContext()
    const source = context.createOscillator(),
      sink = context.createMediaStreamDestination()
    source.connect(sink)
    source.start()
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => sink.stream })
  })
  await page.route('**/v1/media/search/audio?*', (route) =>
    route.fulfill({
      json: {
        results: ['us', 'uk'].map((accent) => ({
          accent,
          candidateId: accent,
          label: 'flutter',
          ipa: '',
          previewUrl: locationForTest('/unavailable-sample'),
        })),
      },
    }),
  )
  await page.route('**/unavailable-sample', (route) => route.fulfill({ status: 404 }))
  let bytes = 0
  await page.route('**/v1/media/presign', (route) => {
    expect(route.request().postDataJSON().source).toBe('mic_record')
    return route.fulfill({ json: { mediaId: 'mic', uploadUrl: locationForTest('/signed-put') } })
  })
  await page.route('**/signed-put', (route) => {
    bytes = route.request().postDataBuffer()?.length || 0
    expect(route.request().headers().authorization).toBeUndefined()
    return route.fulfill({ status: 200 })
  })
  await page.route('**/v1/media/mic/complete', (route) =>
    route.fulfill({
      json: {
        mediaId: 'mic',
        filename: 'recording.webm',
        kind: 'audio',
        publicUrl: locationForTest('/unavailable-sample'),
      },
    }),
  )
  await button('Find audio').click()
  await button('Search').click()
  await button('Select US English').click()
  await button('Select UK English').click()
  await button('Record').click()
  await expect(button('Stop recording')).toBeVisible()
  await page.waitForTimeout(2000)
  await button('Stop recording').click()
  await expect(page.locator('.audio-seek .audio-wave i')).toHaveCount(92)
  await button('Loop').click()
  await page.getByLabel('Playback speed').selectOption('0.75')
  await button('Play').click()
  await expect(button('Pause')).toBeVisible()
  await button('Use audio').click()
  await expect(page.getByRole('region', { name: 'Find audio' })).toHaveCount(0)
  await expect(page.locator('#note').getByText('recording.webm')).toBeVisible()
  expect(bytes).toBeGreaterThan(100)
}
