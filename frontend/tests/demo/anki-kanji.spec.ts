import { expect, test } from '@playwright/test'

type Note = { fields: Record<string, string>; modelName: string; deckName: string }
test('Modern Kanji Model preserves exact JSON and requires a fresh mapping after schema changes', async ({
  page,
}, info) => {
  const initial = ['TargetWord', 'Reading', 'Meaning', 'Image', 'Audio', 'DistractorJSON']
  let fields = initial
  const notes: Note[] = []
  const actions: string[] = []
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
    actions.push(action)
    const responses: Record<string, unknown> = {
      requestPermission: { permission: 'granted', version: 6 },
      getActiveProfile: 'Mock profile',
      deckNamesAndIds: { 'Japanese::Practice': 18, Default: 1 },
      modelNamesAndIds: { 'Modern Kanji Model': 28 },
      modelFieldNames: fields,
      canAddNotesWithErrorDetail: [{ canAdd: true }],
      addNote: 2000 + notes.length,
    }
    expect(Object.hasOwn(responses, action)).toBe(true)
    if (action === 'addNote') notes.push(params.note)
    return route.fulfill({ headers, json: { result: responses[action], error: null } })
  })
  await page.route('**/v1/ai/kanji-distractors', () => {
    throw Error('Demo tile suggestions must not call AI.')
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const select = (name: string) => page.getByRole('combobox', { name, exact: true })
  const input = (name: string) => page.getByRole('textbox', { name, exact: true })
  const wire = page.getByLabel('Serialized tile field')
  await page.goto('/anki')
  await button('Connect to Anki').click()
  await select('Anki deck').selectOption('Japanese::Practice')
  await select('Anki note type').selectOption('Modern Kanji Model')
  await expect(select('Map TargetWord')).toHaveValue('word')
  await expect(select('Map Reading')).toHaveValue('reading')
  await expect(select('Map DistractorJSON')).toHaveValue('kanjiTiles')
  await expect(select('Tile field contents')).toHaveValue('tray')
  await expect(select('Tile field format')).toHaveValue('json')
  await select('Map Reading').selectOption('manual')
  await button('Save mapping').click()
  await expect(page.getByText(/Map exactly one Word/).first()).toBeVisible()
  expect(notes).toHaveLength(0)
  await select('Map Reading').selectOption('reading')
  await button('Save mapping').click()
  await input('TargetWord').fill('売り場')
  await input('Meaning').fill('quầy bán')
  await expect(button('Send to Anki')).toBeDisabled()
  await input('Reading').fill('うりば')
  await input('DistractorJSON').fill('揚、湯 尤bad')
  await expect(button('Send to Anki')).toBeDisabled()
  expect(actions).not.toContain('canAddNotesWithErrorDetail')
  await input('DistractorJSON').fill('揚、湯 売 場 り 揚')
  await button('Add distractor 陽').click()
  await expect(wire).toHaveText('["売","り","場","揚","湯","陽"]')
  await expect(page.getByText('Excluded duplicate or answer tiles: 売 場 り 揚')).toBeVisible()
  await page.screenshot({ path: info.outputPath('kanji-editor.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({ path: info.outputPath('kanji-editor-mobile.png'), fullPage: true })
  await page.setViewportSize({ width: 1440, height: 960 })
  await button('Send to Anki').click()
  await expect(input('TargetWord')).toHaveValue('')
  expect(notes[0]).toMatchObject({
    modelName: 'Modern Kanji Model',
    deckName: 'Japanese::Practice',
    fields: {
      TargetWord: '売り場',
      Reading: 'うりば',
      Meaning: 'quầy bán',
      DistractorJSON: '["売","り","場","揚","湯","陽"]',
    },
  })
  await page.reload()
  await button('Connect to Anki').click()
  await expect(select('Anki deck')).toHaveValue('Japanese::Practice')
  await expect(button('Edit mapping')).toBeVisible()
  await input('TargetWord').fill('人人')
  await input('Reading').fill('ひとびと')
  await input('DistractorJSON').fill('入 人')
  await expect(wire).toHaveText('["人","人","入"]')
  fields = initial.map((name) => (name === 'DistractorJSON' ? 'Tile choices' : name))
  await button('Send to Anki').click()
  await expect(page.getByRole('alert')).toContainText('Refresh Anki')
  expect(notes).toHaveLength(1)
  page.once('dialog', (dialog) => dialog.accept())
  await button('Refresh Anki').click()
  await expect(select('Map Tile choices')).toHaveValue('manual')
  await expect(page.getByText('Removed or renamed: DistractorJSON')).toBeVisible()
  await expect(input('TargetWord')).toHaveValue('人人')
  await expect(button('Send to Anki')).toBeDisabled()
  await select('Map Tile choices').selectOption('kanjiTiles')
  await select('Tile field contents').selectOption('distractors')
  await select('Tile field format').selectOption('pipe')
  await button('Save mapping').click()
  await input('Tile choices').fill('入 八')
  await expect(wire).toHaveText('入|八')
  await button('Send to Anki').click()
  await expect(input('TargetWord')).toHaveValue('')
  expect(notes[1]).toMatchObject({
    deckName: 'Japanese::Practice',
    fields: { TargetWord: '人人', Reading: 'ひとびと', 'Tile choices': '入|八' },
  })
  expect(notes[1].fields).not.toHaveProperty('DistractorJSON')
  await page.reload()
  await button('Connect to Anki').click()
  await button('Edit mapping').click()
  await expect(select('Tile field contents')).toHaveValue('distractors')
  await expect(select('Tile field format')).toHaveValue('pipe')
  expect(notes).toHaveLength(2)
})
