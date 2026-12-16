// The Anki card, not the composer, owns shuffling and grading.
export const maxTiles = 24
export const tileSeparators = {
  json: 'JSON array',
  comma: 'Comma (,)',
  japaneseComma: 'Japanese comma (、)',
  space: 'Space',
  pipe: 'Pipe (|)',
  joined: 'No separator',
} as const

export type TileFormat = {
  contents: 'tray' | 'distractors'
  separator: keyof typeof tileSeparators
}
export const defaultTileFormat: TileFormat = { contents: 'tray', separator: 'json' }

const japanese =
  /^(?:[\p{Unified_Ideograph}\p{Script=Hiragana}\p{Script=Katakana}々〇〆ー][\u3099\u309A\uFE00-\uFE0F\u{E0100}-\u{E01EF}]*)$/u
const han = /^\p{Unified_Ideograph}$/u
const separators = /[\s,、，;；|]+/u
const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' })
const glyphs = (s: string) => Array.from(segmenter.segment(s), ({ segment }) => segment)
const identity = (s: string) => s.normalize('NFKC')
const isGlyph = (s: string) => japanese.test(s) && !/^[\p{M}]/u.test(s)

export function analyzeTiles(word: string, draft: string) {
  const answer = glyphs(word)
  const extras: string[] = []
  const invalid: string[] = []
  const ignored: string[] = []
  const used = new Set(answer.map(identity))
  for (const token of draft.split(separators).flatMap(glyphs)) {
    if (!isGlyph(token)) invalid.push(token)
    else if (used.has(identity(token))) ignored.push(token)
    else {
      used.add(identity(token))
      extras.push(token)
    }
  }
  const issue = !answer.length
    ? 'Enter the target word first.'
    : !answer.every(isGlyph)
      ? 'Use Japanese characters only in the target word, with no spaces or punctuation.'
      : invalid.length
        ? 'Remove invalid tile characters: ' + [...new Set(invalid)].join(' ') + '.'
        : answer.length + extras.length > maxTiles
          ? 'Use no more than ' + maxTiles + ' tiles including the answer.'
          : ''
  return { answer, extras, ignored, issue }
}

// Keep literal JSON in Anki for templates using raw-text HTML elements as
// well as templates reading textContent. Never allow arbitrary text/markup
// through this exception: every value must be a safe Japanese grapheme.
export function canonicalTileJson(text: string) {
  const tiles: unknown = JSON.parse(text)
  if (
    !Array.isArray(tiles) ||
    tiles.length > maxTiles ||
    !tiles.every((t) => typeof t === 'string' && glyphs(t).length === 1 && isGlyph(t))
  )
    throw Error('Invalid JSON tile field.')
  return JSON.stringify(tiles)
}

const delimiter: Record<Exclude<TileFormat['separator'], 'json'>, string> = {
  comma: ',',
  japaneseComma: '、',
  space: ' ',
  pipe: '|',
  joined: '',
}
export function serializeTiles(tiles: ReturnType<typeof analyzeTiles>, format: TileFormat) {
  if (tiles.issue) return ''
  const chars = format.contents === 'tray' ? [...tiles.answer, ...tiles.extras] : tiles.extras
  return format.separator === 'json' ? JSON.stringify(chars) : chars.join(delimiter[format.separator])
}

// Strict endpoint accepts up to 8 Han code points and at most 12 distinct target + suggested tiles.
// Other answer glyphs (including kana and 々) still go into the final tray unmodified.
export function shapeRequest(word: string, tiles: ReturnType<typeof analyzeTiles>) {
  const hanOnly = [...new Set(Array.from(word).filter((c) => han.test(c)))].join('')
  const n = Array.from(hanOnly).length
  const count = Math.min(8, 12 - n, maxTiles - tiles.answer.length - tiles.extras.length)
  if (tiles.issue || !n || n > 8 || count < 1) return null
  return { word: hanOnly, reading: '', meaning: '', count, similarity: 'shape' as const }
}

const shapeFamilies = [
  '場揚湯陽塲暘傷',
  '売壱読涜続壳',
  '士土未末木本禾',
  '問間聞閃閑開閉関閥',
  '時持待侍特詩寺',
  '晴清精情請青静',
  '鳥烏島鳴鴨',
  '入人八大犬太天夫',
  '形刑型研',
  '海毎梅悔母',
  '休体林村材',
]

export function offlineShapes(answer: string[]) {
  const related = shapeFamilies.filter((g) => answer.some((c) => g.includes(c)))
  return related.flatMap((g) => Array.from(g))
}

export function availableShapes(tiles: ReturnType<typeof analyzeTiles>, candidates: unknown[]) {
  const seen = new Set([...tiles.answer, ...tiles.extras].map(identity))
  const choices: string[] = []
  for (const value of candidates) {
    if (typeof value !== 'string' || !han.test(value) || seen.has(identity(value))) continue
    seen.add(identity(value))
    choices.push(value)
  }
  return choices
}

const formatKey = (key: string, tileField: string) => key + '.kanji-format:' + JSON.stringify(tileField)
export function readTileFormat(key: string, tileField: string): TileFormat | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(formatKey(key, tileField)) || 'null')
    if (
      value &&
      (value.contents === 'tray' || value.contents === 'distractors') &&
      Object.hasOwn(tileSeparators, value.separator)
    )
      return { contents: value.contents, separator: value.separator }
  } catch {
    /* Missing/bad preference is not a valid custom format. */
  }
}

export function saveTileFormat(key: string, tileField: string, format: TileFormat) {
  localStorage.setItem(formatKey(key, tileField), JSON.stringify(format))
}
