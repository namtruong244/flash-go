// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../src/api/client'
import { KanjiTiles } from '../../src/features/anki/KanjiTiles'
import { loadFields, mappingKey, pairs } from '../../src/features/anki/mapping'
import {
  analyzeTiles,
  availableShapes,
  canonicalTileJson,
  defaultTileFormat,
  offlineShapes,
  readTileFormat,
  saveTileFormat,
  serializeTiles,
  shapeRequest,
} from '../../src/features/anki/kanji'

vi.mock('../../src/api/client', () => ({ api: vi.fn() }))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  vi.unstubAllEnvs()
  localStorage.clear()
})

describe('Kanji tile data', () => {
  it('preserves kana, answer order and exact multiplicity while ruling out duplicates', () => {
    const plain = analyzeTiles('売り場', 'り、揚,湯|陽；売 揚')
    expect(plain).toMatchObject({
      answer: ['売', 'り', '場'],
      extras: ['揚', '湯', '陽'],
      ignored: ['り', '売', '揚'],
      issue: '',
    })
    expect(serializeTiles(plain, defaultTileFormat)).toBe('["売","り","場","揚","湯","陽"]')
    expect(serializeTiles(analyzeTiles('人人', '人 入 八'), defaultTileFormat)).toBe(
      '["人","人","入","八"]',
    )
    expect(serializeTiles(analyzeTiles('人々', '入'), defaultTileFormat)).toBe('["人","々","入"]')
    expect(serializeTiles(analyzeTiles('𠮷野', '吉'), defaultTileFormat)).toBe('["𠮷","野","吉"]')
    expect(serializeTiles(analyzeTiles('か\u3099', 'が か'), defaultTileFormat)).toBe(
      '["か\u3099","か"]',
    )
  })
  it('supports both full pool and distractors-only formats explicitly', () => {
    const t = analyzeTiles('食べる', '飲　飯')
    expect(serializeTiles(t, { contents: 'tray', separator: 'comma' })).toBe('食,べ,る,飲,飯')
    expect(serializeTiles(t, { contents: 'distractors', separator: 'japaneseComma' })).toBe('飲、飯')
    expect(serializeTiles(t, { contents: 'distractors', separator: 'json' })).toBe('["飲","飯"]')
    expect(serializeTiles(t, { contents: 'tray', separator: 'space' })).toBe('食 べ る 飲 飯')
    expect(serializeTiles(t, { contents: 'tray', separator: 'pipe' })).toBe('食|べ|る|飲|飯')
    expect(serializeTiles(t, { contents: 'tray', separator: 'joined' })).toBe('食べる飲飯')
    expect(serializeTiles(analyzeTiles('明', ''), { contents: 'distractors', separator: 'json' })).toBe(
      '[]',
    )
  })
  it.each([
    ['', '揚', /target word/],
    ['売 り 場', '揚', /Japanese characters/],
    ['売り場', 'abc揚', /Remove invalid tile/],
    ['売り場', '<script>', /Remove invalid tile/],
    ['人人'.repeat(13), '入', /no more than 24/],
    ['あ😀', '', /Japanese characters/],
  ])('never serializes invalid word or tile input: %s', (word, draft, issue) => {
    const tiles = analyzeTiles(word, draft)
    expect(tiles.issue).toMatch(issue)
    expect(serializeTiles(tiles, defaultTileFormat)).toBe('')
  })
  it('only passes a valid, canonical Japanese tile array to the raw-JSON format', () => {
    expect(canonicalTileJson(' ["売", "り", "場"] ')).toBe('["売","り","場"]')
    for (const bad of [
      '{"a":"売"}',
      '["読売"]',
      '["</script>"]',
      '[42]',
      '[null]',
      '["引用","<>"]',
      '["\u3099"]',
    ]) {
      expect(() => canonicalTileJson(bad)).toThrow()
    }
  })
  it('uses the shape-only API without kana, repeats, manual values or attachments', () => {
    expect(shapeRequest('売り場', analyzeTiles('売り場', ''))).toEqual({
      word: '売場',
      reading: '',
      meaning: '',
      count: 8,
      similarity: 'shape',
    })
    expect(shapeRequest('人人', analyzeTiles('人人', ''))?.word).toBe('人')
    expect(shapeRequest('安全性確認中学校長', analyzeTiles('安全性確認中学校長', ''))).toBeNull()
    expect(shapeRequest('ひらがな', analyzeTiles('ひらがな', ''))).toBeNull()
    const tray = analyzeTiles('売り場', '揚')
    expect(availableShapes(tray, ['場', '揚', '湯', '湯', 'り', null, '𠮷', 'ABC', '歌手'])).toEqual([
      '湯',
      '𠮷',
    ])
    expect(availableShapes(tray, offlineShapes(tray.answer))).toEqual(
      expect.arrayContaining(['湯', '陽']),
    )
  })
  it('scopes format to the exact profile/model/field and never saves fill values', () => {
    const key = mappingKey('user', 'Profile', 10)
    const model = loadFields(
      ['TargetWord', 'Reading', 'Meaning', 'Image', 'Audio', 'DistractorJSON'],
      key,
    )
    const roles = pairs(model.fields)
    expect(roles).toEqual([
      ['TargetWord', 'word'],
      ['Reading', 'reading'],
      ['Meaning', 'meaning'],
      ['Image', 'image'],
      ['Audio', 'audio'],
      ['DistractorJSON', 'kanjiTiles'],
    ])
    localStorage.setItem(key, JSON.stringify(roles))
    expect(readTileFormat(key, 'DistractorJSON')).toBeUndefined()
    saveTileFormat(key, 'DistractorJSON', { contents: 'distractors', separator: 'pipe' })
    expect(readTileFormat(key, 'DistractorJSON')).toEqual({ contents: 'distractors', separator: 'pipe' })
    expect(readTileFormat(mappingKey('user', 'Other', 10), 'DistractorJSON')).toBeUndefined()
    expect(readTileFormat(key, 'New tile field')).toBeUndefined()
    expect(loadFields(['TargetWord', 'Reading', 'New tile field'], key)).toMatchObject({
      changed: ['New tile field'],
      reviewed: false,
    })
  })
})

function setup() {
  vi.stubEnv('VITE_DEMO_MODE', '0')
  const word = '売り場'
  const draft = '揚'
  const change = vi.fn()
  const tiles = analyzeTiles(word, draft)
  render(
    <KanjiTiles
      {...{
        name: 'DistractorJSON',
        draft,
        change,
        word,
        tiles,
        disabled: false,
        format: defaultTileFormat,
        packed: serializeTiles(tiles, defaultTileFormat),
      }}
    />,
  )
  return change
}

it('offers only valid shape suggestions and does not save or change the draft until selected', async () => {
  vi.mocked(api).mockResolvedValueOnce({
    suggestions: [
      { kanji: '陽', similarityType: 'shape' },
      { kanji: '陽', similarityType: 'shape' },
      { kanji: '見', similarityType: 'meaning' },
      { kanji: '場', similarityType: 'shape' },
      { kanji: '</script>', similarityType: 'shape' },
      null,
    ],
  })
  const change = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Suggest similar kanji' }))
  const result = await screen.findByText('AI shape suggestions · click to add')
  expect(result).toBeTruthy()
  expect(api).toHaveBeenCalledWith(
    '/ai/kanji-distractors',
    'POST',
    {
      word: '売場',
      reading: '',
      meaning: '',
      count: 8,
      similarity: 'shape',
    },
    expect.any(AbortSignal),
  )
  expect(change).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: 'Add distractor 見' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Add distractor 場' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Add distractor 陽' }))
  expect(change).toHaveBeenCalledWith('揚 陽')
})
it('keeps the draft when AI is unavailable', async () => {
  vi.mocked(api).mockRejectedValueOnce(Error('AI unavailable'))
  const change = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Suggest similar kanji' }))
  expect((await screen.findByRole('alert')).textContent).toContain('AI unavailable')
  expect(change).not.toHaveBeenCalled()
  expect((screen.getByRole('button', { name: 'Add distractor 湯' }) as HTMLButtonElement).disabled).toBe(
    false,
  )
})
