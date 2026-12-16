import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnkiConnect, type Target } from '../../src/features/anki/client'
import { fillBlanks, loadFields, mappingKey, pairs } from '../../src/features/anki/mapping'

const key = mappingKey('me', 'Training', 20)
afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})
describe('Anki field mapping', () => {
  it('retains roles by exact field name across reordering and flags additions/renames', () => {
    const initial = loadFields(['Expression', 'Tuỳ ý', 'Nghĩa VN', 'Sentence', '__proto__'], key)
    expect(initial.reviewed).toBe(false)
    expect(initial.fields.map((f) => f.role)).toEqual(['word', 'manual', 'meaning', 'example', 'manual'])
    initial.fields[1].role = 'ipa'
    initial.fields[0].value = 'private draft'
    localStorage.setItem(key, JSON.stringify(pairs(initial.fields)))
    expect(localStorage.getItem(key)).not.toContain('private draft')
    const names = ['Tuỳ ý', 'Sentence', 'Nghĩa VN', 'Expression', '__proto__']
    expect(loadFields(names, key).reviewed).toBe(true)
    expect(loadFields(names, mappingKey('me', 'Other', 20)).reviewed).toBe(false)
    expect(loadFields(names, mappingKey('me', 'Training', 22)).reviewed).toBe(false)
    const updated = loadFields([...names.slice(0, -1), 'Image'], key)
    expect(updated).toMatchObject({ changed: ['Image'], removed: ['__proto__'], reviewed: false })
    expect(updated.fields[0].role).toBe('ipa')
  })
  it('never overwrites a draft or a manual field with AI values', () => {
    const { fields } = loadFields(['Word', 'Meaning', 'Example', 'Notes', 'IPA'], key)
    fields[0].value = 'go'
    fields[1].value = 'my definition'
    const result = fillBlanks(fields, { meaning: 'ignored', example: 'I go.', ipa: '/ɡoʊ/' })
    expect(result.map((f) => f.value)).toEqual(['go', 'my definition', 'I go.', '', '/ɡoʊ/'])
  })
})
const target: Target = {
  profile: 'Training',
  deckName: 'Test',
  deckId: 10,
  modelName: 'Custom',
  modelId: 20,
  fields: ['Term', 'Details'],
}
const entries = [
  { name: 'Term', value: 'bat' },
  { name: 'Details', value: '<img onerror=x> &\n[sound:file.mp3]' },
]
function fake(overrides: Record<string, unknown> = {}) {
  const replies: Record<string, unknown> = {
    requestPermission: { permission: 'granted', requireApikey: true },
    getActiveProfile: target.profile,
    deckNamesAndIds: { Test: 10 },
    modelNamesAndIds: { Custom: 20 },
    modelFieldNames: target.fields,
    canAddNotesWithErrorDetail: [{ canAdd: true }],
    addNote: 100,
    ...overrides,
  }
  const calls: { action: string; params: Record<string, unknown>; key?: string }[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    expect(url).toBe('http://127.0.0.1:8765/')
    expect(init).toMatchObject({
      credentials: 'omit',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
    })
    const request = JSON.parse(String(init.body))
    calls.push(request)
    const reply = replies[request.action]
    return Response.json({ result: typeof reply === 'function' ? reply() : reply, error: null })
  })
  return calls
}
describe('AnkiConnect transport', () => {
  it('does not send the session-only key until permission is granted', async () => {
    const calls = fake()
    await expect(new AnkiConnect().connect()).rejects.toThrow(/key/)
    expect(calls).toHaveLength(1)
    await new AnkiConnect('test').connect()
    expect(calls[1]).not.toHaveProperty('key')
    expect(calls[2].key).toBe('test')
    expect(localStorage.length).toBe(0)
  })
  it('never reads a collection after a denial', async () => {
    const calls = fake({ requestPermission: { permission: 'denied' } })
    await expect(new AnkiConnect().connect()).rejects.toThrow(/denied/)
    expect(calls).toHaveLength(1)
  })
  it('preflights before one escaped insert into the selected model and deck', async () => {
    const calls = fake()
    expect(await new AnkiConnect().send(target, entries)).toBe(100)
    expect(calls.at(-1)).toMatchObject({
      action: 'addNote',
      version: 6,
      params: {
        note: {
          deckName: 'Test',
          modelName: 'Custom',
          fields: { Term: 'bat', Details: '&lt;img onerror=x&gt; &amp;<br>&#91;sound:file.mp3]' },
          options: { allowDuplicate: false },
        },
      },
    })
    expect(calls.filter((c) => c.action === 'addNote')).toHaveLength(1)
  })
  it.each([
    { modelFieldNames: ['Details', 'Term'] },
    { getActiveProfile: 'Other' },
    { modelNamesAndIds: { Custom: 22 } },
    { deckNamesAndIds: { Test: 11 } },
    { canAddNotesWithErrorDetail: [{ canAdd: false, error: 'Duplicate' }] },
  ])('refuses stale or invalid destinations without a write: %o', async (overrides) => {
    const calls = fake(overrides)
    await expect(new AnkiConnect().send(target, entries)).rejects.toThrow()
    expect(calls.some((c) => c.action === 'addNote')).toBe(false)
  })
  it('rechecks schema even if fields change during preflight', async () => {
    let n = 0
    const calls = fake({ modelFieldNames: () => (n++ ? ['Other'] : target.fields) })
    await expect(new AnkiConnect().send(target, entries)).rejects.toThrow(/Refresh/)
    expect(calls.some((c) => c.action === 'addNote')).toBe(false)
  })
  it('does not retry an uncertain write', async () => {
    const calls = fake({ addNote: null })
    await expect(new AnkiConnect().send(target, entries)).rejects.toThrow(/Check its Browser/)
    expect(calls.filter((c) => c.action === 'addNote')).toHaveLength(1)
  })
})

describe('Anki JSON tile transport', () => {
  it('stores literal validated JSON in only the generated tile field', async () => {
    const calls = fake()
    const value = '["売","り","場","陽"]'
    await new AnkiConnect().send(target, [
      { name: 'Term', value: '"売り場"' },
      { name: 'Details', value, format: 'tile-json' },
    ])
    expect(calls.at(-1)).toMatchObject({
      action: 'addNote',
      params: { note: { fields: { Term: '&quot;売り場&quot;', Details: value } } },
    })
  })
  it('never accepts markup in the literal JSON path', async () => {
    const calls = fake()
    await expect(
      new AnkiConnect().send(target, [
        { name: 'Term', value: '売り場' },
        { name: 'Details', value: '["</script>"]', format: 'tile-json' },
      ]),
    ).rejects.toThrow(/Invalid JSON tile/)
    expect(calls.some(({ action }) => action === 'addNote')).toBe(false)
  })
})
