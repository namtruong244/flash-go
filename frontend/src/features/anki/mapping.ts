import type { Entry } from './client'
export const labels = {
  manual: 'Manual text',
  word: 'Word or phrase',
  meaning: 'Meaning',
  ipa: 'IPA',
  reading: 'Japanese reading',
  kanjiTiles: 'Kanji tile pool',
  example: 'Example sentence',
  image: 'Image',
  audio: 'Audio',
  blank: 'Leave empty',
}
export type Role = keyof typeof labels
export type Field = Entry & { role: Role }
export type Pair = [string, Role]
export function mappingKey(user: string, profile: string, id: number) {
  return 'flash-go.anki.v1:' + JSON.stringify([user, profile, id])
}
function guess(name: string): Role {
  const n = name
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[\s_-]/g, '')
  if (/^(expression|term|front|word|phrase|headword|targetword|vocabulary|tuvung|tu|単語)$/.test(n))
    return 'word'
  if (/^(back|meaning|nghia|vietnamese|nghiavn|definition|translation|gloss|意味)$/.test(n))
    return 'meaning'
  if (/^(example|examplesentence|sentence|vidu|例文)$/.test(n)) return 'example'
  if (/^(audio|sound|audio(us|uk)|amthanh|音声)$/.test(n)) return 'audio'
  if (/^(image|illustration|hinhanh|picture|photo|画像)$/.test(n)) return 'image'
  if (/^(reading|japanesereading|kana|yomi|yomigana|furigana|読み|読み方|よみ)$/.test(n))
    return 'reading'
  if (n === 'distractorjson') return 'kanjiTiles'
  if (/^(ipa|phienam|phonetic|phonetics)$/.test(n)) return 'ipa'
  return 'manual'
}
export const pairs = (fields: Field[]): Pair[] => fields.map((f) => [f.name, f.role])
export function loadFields(names: string[], key: string, previous: Field[] = []) {
  let saved: Pair[] = []
  try {
    const data = JSON.parse(localStorage.getItem(key) || '[]')
    if (
      Array.isArray(data) &&
      data.every(
        (p) =>
          Array.isArray(p) &&
          typeof p[0] === 'string' &&
          typeof p[1] === 'string' &&
          Object.hasOwn(labels, p[1]),
      )
    )
      saved = data
  } catch {
    /* A corrupted preference must not silently approve an unknown mapping. */
  }
  const roles = new Map(saved)
  const fields = names.map(
    (name) =>
      previous.find((f) => f.name === name) || { name, role: roles.get(name) ?? guess(name), value: '' },
  )
  const changed = fields.filter((f) => !roles.has(f.name)).map((f) => f.name)
  const removed = [...roles.keys()].filter((name) => !names.includes(name))
  const reviewed = !removed.length && fields.every((f) => roles.get(f.name) === f.role)
  return { key, fields, reviewed, changed: saved.length ? changed : [], removed }
}
export type Suggestion = { meaning: string; example: string; ipa: string }
export function fillBlanks(fields: Field[], choice: Suggestion) {
  return fields.map((f) =>
    !f.value && (f.role === 'meaning' || f.role === 'example' || f.role === 'ipa')
      ? { ...f, value: choice[f.role] }
      : f,
  )
}
