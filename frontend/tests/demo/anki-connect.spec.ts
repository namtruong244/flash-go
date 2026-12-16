import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
type Note = { fields: Record<string, string>; audio?: { data: string }[]; picture?: { data: string }[] }

test('Anki desk maps custom fields, fills only approved blanks, and adds ten simulated notes', async ({
  page,
}, info) => {
  const written: Note[] = []
  let fields = ['Expression', 'Vietnamese gloss', 'Sentence', 'Phonetic', 'Notes', 'Picture', 'AudioUS']
  const calls: string[] = []
  let duplicate = false
  // Intercept every request at the Anki origin before navigation, even on a developer machine.
  await page.route('http://127.0.0.1:8765/**', async (route) => {
    const req = route.request()
    const headers = {
      'access-control-allow-origin': req.headers().origin || '*',
      'access-control-allow-headers': 'content-type',
      'access-control-allow-methods': 'POST, OPTIONS',
    }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const { action, params, version } = req.postDataJSON()
    expect(version).toBe(6)
    expect(req.headers()).not.toHaveProperty('authorization')
    calls.push(action)
    const responses: Record<string, unknown> = {
      requestPermission: { permission: 'granted', version: 6, requireApikey: false },
      getActiveProfile: 'Practice',
      deckNamesAndIds: { 'Demo::English': 15, Default: 1 },
      modelNamesAndIds: { 'Custom EN → VI': 11, Other: 20 },
      modelFieldNames: fields,
      canAddNotesWithErrorDetail: [
        duplicate ? { canAdd: false, error: 'This is a duplicate' } : { canAdd: true },
      ],
      addNote: 1000 + written.length,
    }
    expect(Object.hasOwn(responses, action)).toBe(true)
    if (action === 'addNote') written.push(params.note)
    return route.fulfill({ headers, json: { result: responses[action], error: null } })
  })
  await page.goto('/')
  await page.getByRole('link', { name: 'Anki', exact: true }).click()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const input = (name: string) => page.getByRole('textbox', { name, exact: true })
  const select = (name: string) => page.getByRole('combobox', { name, exact: true })
  await expect(button('Connect to Anki')).toBeVisible()
  expect(calls).toHaveLength(0)
  await button('Connect to Anki').click()
  await select('Anki deck').selectOption({ label: 'Demo::English' })
  await select('Anki note type').selectOption({ label: 'Custom EN → VI' })
  await select('Map Vietnamese gloss').selectOption('meaning')
  await button('Save mapping').click()
  await input('Expression').fill('bat')
  await input('Notes').fill('My own note')
  await button('Try sample').click()
  await page.getByRole('button', { name: /gậy bóng chày/ }).click()
  await expect(input('Vietnamese gloss')).toHaveValue('gậy bóng chày')
  await expect(input('Notes')).toHaveValue('My own note')
  await button('Add image').click()
  await page
    .getByLabel('Upload Gemini image')
    .setInputFiles({
      name: 'test.png',
      mimeType: 'image/png',
      buffer: await readFile('public/icons/flash-go-brand-126.png'),
    })
  await button('Use image').click()
  await expect(page.getByAltText('Selected crop')).toBeVisible()
  await button('Find audio').click()
  // A short silent mono WAV, not a real pronunciation.
  const data = Buffer.alloc(1644)
  data.write('RIFF')
  data.writeUInt32LE(1636, 4)
  data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(1, 22)
  data.writeUInt32LE(8000, 24)
  data.writeUInt32LE(16000, 28)
  data.writeUInt16LE(2, 32)
  data.writeUInt16LE(16, 34)
  data.write('data', 36)
  data.writeUInt32LE(1600, 40)
  await page
    .getByLabel('Or upload audio')
    .setInputFiles({ name: 'clip.wav', mimeType: 'audio/wav', buffer: data })
  await button('Use audio').click()
  await expect(page.getByLabel('Selected recording')).toBeVisible()
  await page.screenshot({ path: info.outputPath('anki-custom.png'), fullPage: true })
  duplicate = true
  await button('Send to Anki').click()
  await expect(page.getByRole('alert')).toContainText('duplicate')
  expect(written).toHaveLength(0)
  duplicate = false
  await button('Send to Anki').click()
  await expect(input('Expression')).toHaveValue('')
  expect(written[0]).toMatchObject({
    deckName: 'Demo::English',
    modelName: 'Custom EN → VI',
    fields: {
      Expression: 'bat',
      'Vietnamese gloss': 'gậy bóng chày',
      Notes: 'My own note',
      Picture: '',
      AudioUS: '',
    },
    picture: [{ fields: ['Picture'], deleteExisting: false }],
    audio: [{ fields: ['AudioUS'], deleteExisting: false }],
  })
  expect(written[0].picture?.[0].data.length).toBeGreaterThan(100)
  expect(written[0].audio?.[0].data).toBe(data.toString('base64'))
  await page.reload()
  await button('Connect to Anki').click()
  await expect(select('Anki note type')).toHaveValue('Custom EN → VI')
  await expect(button('Edit mapping')).toBeVisible()
  await input('Expression').fill('come across')
  fields = fields.map((name) => (name === 'Notes' ? 'Personal notes' : name))
  await button('Send to Anki').click()
  await expect(page.getByRole('alert')).toContainText('Refresh Anki')
  expect(written).toHaveLength(1)
  await button('Refresh Anki').click()
  await expect(select('Map Vietnamese gloss')).toHaveValue('meaning')
  await expect(select('Map Personal notes')).toHaveValue('manual')
  await expect(input('Expression')).toHaveValue('come across')
  await button('Save mapping').click()
  for (const word of [
    'come across',
    'keep up',
    'hello',
    'bird',
    'pear',
    'leaf',
    'work',
    'learn',
    'study',
  ]) {
    await input('Expression').fill(word)
    if (['come across', 'keep up', 'hello'].includes(word)) {
      await button('Try sample').click()
      await page.getByRole('button', { name: /Fill empty fields/ }).click()
    } else await input('Vietnamese gloss').fill('Manual example')
    await button('Send to Anki').click()
    await expect(input('Expression')).toHaveValue('')
  }
  expect(written).toHaveLength(10)
  expect(written[1].fields['Vietnamese gloss']).toBe('tình cờ bắt gặp')
  expect(written[1]).not.toHaveProperty('audio')
  expect(written[1]).not.toHaveProperty('picture')
  expect(written[1].fields).not.toHaveProperty('Notes')
})
