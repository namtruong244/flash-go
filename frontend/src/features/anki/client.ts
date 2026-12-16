import { canonicalTileJson } from './kanji'

// Direct browser client: no proxy and no Flash Go credentials on loopback.
const endpoint = 'http://127.0.0.1:8765/'
type Action =
  | 'requestPermission'
  | 'getActiveProfile'
  | 'modelNamesAndIds'
  | 'deckNamesAndIds'
  | 'modelFieldNames'
  | 'canAddNotesWithErrorDetail'
  | 'addNote'
export type Catalog = { profile: string; models: Record<string, number>; decks: Record<string, number> }
export type Target = {
  profile: string
  modelName: string
  modelId: number
  deckName: string
  deckId: number
  fields: string[]
}
export type Entry = { name: string; value: string | File; format?: 'tile-json' }

const extensions: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm',
  'audio/mp4': 'm4a',
}
export function checkFile(file: File, kind: 'audio' | 'image') {
  if (!file.type.startsWith(kind + '/') || !Object.hasOwn(extensions, file.type.split(';')[0]))
    throw Error('Choose a supported ' + kind + ' file.')
  if (!file.size || file.size > 5 * 1024 * 1024) throw Error('Choose a non-empty file up to 5 MB.')
}
function encode(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(Error('Cannot read the attachment. Select the file again.'))
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.readAsDataURL(file)
  })
}

function plainText(text: string) {
  // Anki fields are HTML. Preserve line breaks and cloze notation, not embedded markup.
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replace(/\[(?=sound:|anki:|\/?latex\]|\$)/gi, '&#91;')
    .replace(/\r\n?|\n/g, '<br>')
}
function validCatalog(value: unknown): value is Record<string, number> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0 &&
    Object.entries(value).every(([name, id]) => name.trim() && Number.isSafeInteger(id))
  )
}
const stale =
  'The Anki profile, deck or note type has changed. Refresh Anki and check the field mapping.'
const uncertain = 'Anki did not confirm the save. Check its Browser before trying again.'

export class AnkiConnect {
  constructor(private readonly key = '') {}
  private async call<T>(action: Action, params: object = {}): Promise<T> {
    if (!import.meta.env.DEV || !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname))
      throw Error('Open the local version of Flash Go on the same computer as Anki.')
    let data: { result: T; error: unknown }
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          version: 6,
          params,
          ...(action !== 'requestPermission' && this.key ? { key: this.key } : {}),
        }),
        signal: AbortSignal.timeout(action === 'requestPermission' ? 90000 : 35000),
      })
      if (!response.ok) throw Error()
      data = await response.json()
      if (!data || !Object.hasOwn(data, 'error') || !Object.hasOwn(data, 'result')) throw Error()
    } catch {
      throw Error(
        action === 'addNote'
          ? uncertain
          : 'Cannot reach AnkiConnect. Open Anki Desktop with the add-on enabled, then check access for ' +
              location.origin +
              '.',
      )
    }
    if (data.error !== null)
      throw Error(typeof data.error === 'string' ? data.error : 'AnkiConnect failed: ' + action)
    return data.result
  }

  async connect() {
    const permission = await this.call<{ permission: string; requireApikey?: boolean }>(
      'requestPermission',
    )
    if (permission?.permission !== 'granted')
      throw Error('Access denied. Only grant access to your trusted local Flash Go origin.')
    if (permission.requireApikey && !this.key)
      throw Error('An AnkiConnect API key is required. Enter it below and reconnect.')
    return this.catalog()
  }
  private async profile() {
    const name = await this.call<string>('getActiveProfile')
    if (typeof name !== 'string' || !name) throw Error('Choose a profile in Anki Desktop first.')
    return name
  }
  async catalog(): Promise<Catalog> {
    const profile = await this.profile()
    const decks = await this.call('deckNamesAndIds')
    const models = await this.call('modelNamesAndIds')
    if (!validCatalog(decks) || !validCatalog(models))
      throw Error('No valid decks or note types returned by Anki.')
    if (profile !== (await this.profile())) throw Error(stale)
    return { profile, decks, models }
  }
  async fields(modelName: string) {
    const names = await this.call<string[]>('modelFieldNames', { modelName })
    if (
      !Array.isArray(names) ||
      !names.length ||
      new Set(names).size !== names.length ||
      names.some((name) => typeof name !== 'string' || !name.trim())
    )
      throw Error('Anki returned invalid field names.')
    return names
  }
  async send(target: Target, entries: Entry[]) {
    const { modelName, deckName, fields, profile } = target
    if (!fields.length || JSON.stringify(entries.map((f) => f.name)) !== JSON.stringify(fields))
      throw Error(stale)
    if (typeof entries[0].value === 'string' && !entries[0].value.trim())
      throw Error('Fill in the first field: ' + fields[0] + '.')
    const verify = async () => {
      const current = await this.catalog()
      if (
        current.profile !== profile ||
        current.models[modelName] !== target.modelId ||
        current.decks[deckName] !== target.deckId ||
        JSON.stringify(await this.fields(modelName)) !== JSON.stringify(fields)
      )
        throw Error(stale)
    }
    await verify()
    const text = Object.fromEntries(
      entries.map(({ name, value, format }) => [
        name,
        typeof value !== 'string'
          ? ''
          : format === 'tile-json'
            ? canonicalTileJson(value)
            : plainText(value),
      ]),
    )
    const note = { modelName, deckName, fields: text, options: { allowDuplicate: false }, tags: [] }
    const preview = { ...text }
    const media = entries.flatMap(({ name, value }) => {
      if (typeof value === 'string') return []
      const audio = value.type.startsWith('audio/')
      checkFile(value, audio ? 'audio' : 'image')
      const filename = 'flashgo-' + crypto.randomUUID() + '.' + extensions[value.type.split(';')[0]]
      preview[name] = audio ? '[sound:' + filename + ']' : '<img src="' + filename + '">'
      return [{ name, file: value, filename, audio }]
    })
    if (media.reduce((total, m) => total + m.file.size, 0) > 20 * 1024 * 1024)
      throw Error('Choose attachments totalling no more than 20 MiB.')
    // Validate with references only; send bytes just once, as part of the single addNote.
    const validation = await this.call<{ canAdd: boolean; error?: string }[]>(
      'canAddNotesWithErrorDetail',
      { notes: [{ ...note, fields: preview }] },
    )
    if (validation?.[0]?.canAdd !== true)
      throw Error(validation?.[0]?.error || 'Anki rejected this note. Check the fields and duplicates.')
    type Attachment = { filename: string; data: string; fields: string[]; deleteExisting: false }
    const audio: Attachment[] = [],
      picture: Attachment[] = []
    for (const item of media) {
      const group = item.audio ? audio : picture
      group.push({
        filename: item.filename,
        data: await encode(item.file),
        fields: [item.name],
        deleteExisting: false,
      })
    }
    await verify()
    if (profile !== (await this.profile())) throw Error(stale)
    const id = await this.call<number>('addNote', {
      note: { ...note, ...(picture.length ? { picture } : {}), ...(audio.length ? { audio } : {}) },
    })
    if (!Number.isSafeInteger(id) || id <= 0) throw Error(uncertain)
    return id
  }
}
