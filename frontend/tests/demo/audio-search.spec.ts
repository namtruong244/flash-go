import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { Field } from '../../src/api/models'

function tone(seconds: number, hz: number) {
  const rate = 16000
  const count = Math.round(rate * seconds)
  const wav = Buffer.alloc(44 + count * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(count * 2, 40)
  for (let i = 0; i < count; i++) {
    const t = i / rate
    const envelope = Math.sin((Math.PI * i) / count) * (0.32 + 0.68 * Math.sin(t * 25) ** 2)
    wav.writeInt16LE(Math.round(14000 * envelope * Math.sin(t * 2 * Math.PI * hz)), 44 + i * 2)
  }
  return wav
}

test('rY3Pd: dock audio search, preview both accents and attach the selected clip', async ({
  page,
  request,
}, info) => {
  const headers = { Authorization: 'Bearer dev' }
  const typeRes = await request.post('/v1/note-types', {
    headers,
    data: { name: 'Bird vocabulary', cloneFromNoteTypeId: 'basic' },
  })
  expect(typeRes.ok()).toBeTruthy()
  const { noteTypeId } = (await typeRes.json()) as { noteTypeId: string }
  const path = '/v1/note-types/' + noteTypeId + '/fields'
  let fields: Field[] = []
  for (const name of ['Example', 'Memory cue']) {
    const response = await request.post(path, {
      headers,
      data: { name, type: 'text', showOnSide: 'back' },
    })
    expect(response.ok()).toBeTruthy()
    fields = (await response.json()).fields
  }
  const names = ['Word', 'Meaning', 'Example', 'Image', 'Audio', 'Memory cue']
  const renamed = fields
    .map((field) => ({
      ...field,
      name: field.fieldId === 'front' ? 'Word' : field.fieldId === 'back' ? 'Meaning' : field.name,
    }))
    .sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name))
  expect((await request.put(path, { headers, data: { fields: renamed } })).ok()).toBeTruthy()
  const deckList = await (await request.get('/v1/decks?status=active', { headers })).json()
  const deck = deckList.decks.find((d: { name: string }) => d.name === 'English in Motion')
  const clips = [
    { candidateId: 'test-us', accent: 'us', label: 'perch', ipa: '/pɝːtʃ/', durationMs: 1000 },
    { candidateId: 'test-uk', accent: 'uk', label: 'perch', ipa: '/pɜːtʃ/', durationMs: 900 },
  ]
  const searched: URL[] = []
  const url = (id: string) =>
    new URL('/test-audio/' + id + '.wav', 'http://127.0.0.1:' + new URL(page.url()).port).href
  await page.route('**/v1/media/search/audio?*', (route) => {
    const query = new URL(route.request().url())
    searched.push(query)
    return route.fulfill({
      json: {
        results:
          query.searchParams.get('scope') === 'sentence'
            ? []
            : clips.map((c) => ({ ...c, previewUrl: url(c.candidateId) })),
      },
    })
  })
  await page.route('**/test-audio/*.wav', (route) => {
    const us = route.request().url().endsWith('test-us.wav')
    const wav = us ? tone(1, 300) : tone(0.9, 380)
    const match = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '')
    if (!match)
      return route.fulfill({
        contentType: 'audio/wav',
        headers: { 'Accept-Ranges': 'bytes' },
        body: wav,
      })
    const start = Number(match[1])
    const end = Math.min(wav.length - 1, match[2] ? Number(match[2]) : wav.length - 1)
    return route.fulfill({
      status: 206,
      contentType: 'audio/wav',
      headers: { 'Content-Range': `bytes ${start}-${end}/${wav.length}`, 'Accept-Ranges': 'bytes' },
      body: wav.subarray(start, end + 1),
    })
  })
  await page.route('**/v1/media/search/audio/import', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ accent: 'uk', sourceUrl: url('test-uk') })
    return route.fulfill({
      status: 201,
      json: { mediaId: 'test-uk', kind: 'audio', publicUrl: url('test-uk'), filename: 'perch-uk.wav' },
    })
  })
  await page.goto('/notes/new?type=' + noteTypeId + '&deck=' + deck.deckId)
  const form = page.locator('#note')
  const word = form.getByLabel('Word *', { exact: true })
  const trigger = form.getByRole('button', { name: 'Find audio' })
  await word.fill('perch')
  await form.getByLabel('Meaning *', { exact: true }).fill('To sit on a branch or ledge.')
  await form.getByLabel('Example', { exact: true }).fill('A kingfisher perched above the river.')
  await form.getByLabel('Memory cue', { exact: true }).fill('Picture a bird balancing on a pencil.')
  if (process.env.FLASH_GO_AUDIO_AUDIT) {
    await form.locator("input[type=file][accept^='image']").setInputFiles({
      name: 'kingfisher.jpg',
      mimeType: 'image/jpeg',
      buffer: await readFile(new URL('../../public/assets/generated-11.jpg', import.meta.url)),
    })
    await expect(form.getByText('kingfisher.jpg')).toBeVisible()
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click()
  }
  await trigger.click()
  const pane = page.getByRole('region', { name: 'Find audio' })
  const query = pane.getByRole('textbox', { name: 'Audio search' })
  await expect(query).toBeFocused()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // The input can take focus while the pane is still sliding into place.
  await expect(async () => {
    const bounds = await pane.boundingBox()
    const paper = await form.locator('.authoring').boundingBox()
    expect(bounds!.x - paper!.x).toBeCloseTo(450, 0)
    expect(bounds!.y).toBeCloseTo(paper!.y, 0)
    expect(bounds!.width).toBeCloseTo(846, 0)
  }).toPass({ timeout: 5000 })
  await query.press('Enter')
  await expect(pane.locator('.audio-wave[data-decoded="true"]')).toHaveCount(3)
  await expect(pane.getByRole('button', { name: 'Select US English' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(pane.getByRole('button', { name: 'Use US audio' })).toBeEnabled()
  const preview = pane.locator('audio')
  const volume = pane.getByRole('button', { name: 'Mute audio' })
  await volume.click()
  await expect(preview).toHaveJSProperty('muted', true)
  await pane.getByRole('button', { name: 'Unmute audio' }).click()
  await pane.getByRole('combobox', { name: 'Playback speed' }).selectOption('0.75')
  await expect(preview).toHaveJSProperty('playbackRate', 0.75)
  await pane.getByRole('button', { name: 'Loop', exact: true }).click()
  await expect(preview).toHaveJSProperty('loop', true)
  const slider = pane.getByRole('slider', { name: 'Seek audio' })
  await expect(preview).toHaveJSProperty('duration', 1)
  await slider.press('ArrowRight')
  await expect
    .poll(() => preview.evaluate((e) => (e as HTMLAudioElement).currentTime))
    .toBeCloseTo(0.001, 3)
  await slider.press('Home')
  await pane.getByRole('button', { name: 'Play US English' }).click()
  await expect(pane.getByRole('button', { name: 'Pause US English' })).toBeVisible()

  if (process.env.FLASH_GO_AUDIO_AUDIT) {
    await page.mouse.move(1, 1)
    await expect
      .poll(() => preview.evaluate((e) => (e as HTMLAudioElement).currentTime), { intervals: [30] })
      .toBeGreaterThan(0.41)
    await page.screenshot({ path: process.env.FLASH_GO_AUDIO_AUDIT, animations: 'disabled' })
    await info.attach('rY3Pd desktop', {
      path: process.env.FLASH_GO_AUDIO_AUDIT,
      contentType: 'image/png',
    })
  }

  await pane.getByRole('button', { name: 'Play UK English' }).click()
  await expect(pane.getByRole('button', { name: 'Use UK audio' })).toBeEnabled()
  await expect(pane.getByRole('button', { name: 'Pause UK English' })).toBeVisible()
  await pane.getByRole('button', { name: 'Example sentence' }).click()
  await expect(query).toHaveValue('A kingfisher perched above the river.')
  await query.press('Enter')
  await expect(pane.getByRole('status').filter({ hasText: 'No audio found' })).toBeVisible()
  expect(searched.map((u) => u.searchParams.get('scope'))).toEqual(['word', 'sentence'])
  await query.press('Escape')
  await expect(pane).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await expect(word).toHaveValue('perch')

  await page.setViewportSize({ width: 390, height: 844 })
  await trigger.click()
  await query.press('Enter')
  await expect(pane.getByRole('button', { name: 'Select UK English' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await pane.getByRole('button', { name: 'Select UK English' }).click()
  await pane.getByRole('button', { name: 'Use UK audio' }).click()
  await expect(pane).toHaveCount(0)
  await expect(form.getByText('perch-uk.wav')).toBeVisible()
})
