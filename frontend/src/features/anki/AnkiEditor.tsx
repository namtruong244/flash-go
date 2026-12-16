import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  Check,
  ChevronDown,
  Image as ImageIcon,
  Link2,
  RefreshCw,
  Settings2,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react'
import { api } from '../../api/client'
import { useUser } from '../../app/AuthProvider'
import { Btn, Head, Label, Problem, useAction, useToast } from '../../design-system'
import { AudioSearchPanel } from '../ai-assist/AudioSearchPanel'
import { ImageSearchPanel } from '../ai-assist/ImageSearchPanel'
import { KanjiTiles, TileFormatSettings } from './KanjiTiles'
import { analyzeTiles, defaultTileFormat, readTileFormat, saveTileFormat, serializeTiles } from './kanji'
import { AnkiConnect, checkFile, type Catalog } from './client'
import {
  fillBlanks,
  labels,
  loadFields,
  mappingKey,
  pairs,
  type Role,
  type Field,
  type Suggestion,
} from './mapping'
import './anki.css'

type Mapping = ReturnType<typeof loadFields>
type Destination = { deckName: string; modelName: string }
const empty: Destination = { modelName: '', deckName: '' }
const sorted = (set: Record<string, number>) => Object.keys(set).sort((a, b) => a.localeCompare(b))
const destinationKey = (user: string, profile: string) =>
  'flash-go.anki.destination:' + JSON.stringify([user, profile])
function recall(user: string, catalog: Catalog) {
  try {
    const saved = JSON.parse(localStorage.getItem(destinationKey(user, catalog.profile)) || '{}')
    return {
      deckName: sorted(catalog.decks).find((name) => catalog.decks[name] === saved.deckId) || '',
      modelName: sorted(catalog.models).find((name) => catalog.models[name] === saved.modelId) || '',
    }
  } catch {
    return empty
  }
}

function AudioDialog({ children, close }: { children: ReactNode; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="paper modal wide anki-audio"
      aria-label="Attach pronunciation"
      onCancel={close}
    >
      {children}
    </dialog>
  )
}

function FilePreview({ file }: { file: File }) {
  const [url, setURL] = useState('')
  useEffect(() => {
    const next = URL.createObjectURL(file)
    setURL(next)
    return () => URL.revokeObjectURL(next)
  }, [file])
  if (!url) return null
  return file.type.startsWith('image/') ? (
    <img src={url} alt="Selected crop" />
  ) : (
    <audio controls src={url} aria-label="Selected recording" />
  )
}

function Suggestions({
  word,
  apply,
  disabled,
}: {
  word: string
  disabled: boolean
  apply: (s: Suggestion) => void
}) {
  const [context, setContext] = useState('')
  const [results, setResults] = useState<{ suggestions: Suggestion[]; demo?: boolean }>()
  const a = useAction()
  const sample = import.meta.env.VITE_DEMO_MODE === '1'
  return (
    <div className="anki-assist stack">
      <div className="row spread wrap">
        <h3>Find the right sense</h3>
        <Btn
          className="compact"
          icon={Sparkles}
          tone="lime"
          disabled={disabled || !word.trim()}
          pending={a.busy}
          onClick={() =>
            a.run(async () => {
              setResults(undefined)
              setResults(
                await api<{ suggestions: Suggestion[]; demo?: boolean }>(
                  '/ai/anki-vocabulary',
                  'POST',
                  { word: word.trim(), context: context.trim() },
                  AbortSignal.timeout(20000),
                ),
              )
            })
          }
        >
          {sample ? 'Try sample' : 'AI suggest'}
        </Btn>
      </div>
      <input
        aria-label="Meaning context"
        placeholder="Context, e.g. a baseball game"
        maxLength={500}
        value={context}
        onChange={(e) => {
          setContext(e.target.value)
          setResults(undefined)
        }}
        disabled={a.busy || disabled}
      />
      <small>
        {sample
          ? 'Demo only. Try bat, hello, come across or keep up.'
          : 'AI Suggest sends the word and context only. Manual fields stay private.'}
      </small>
      <Problem error={a.error} />
      {results && !results.suggestions.length && (
        <small role="status">No suggestions for this term. You can still enter it manually.</small>
      )}
      {results?.suggestions.map((s, i) => (
        <button
          className="anki-choice"
          disabled={disabled}
          key={i}
          onClick={() => {
            apply(s)
            setResults(undefined)
          }}
        >
          <strong>{s.meaning}</strong> {s.ipa}
          <small>{s.example}</small>
          <span>Fill empty fields →</span>
        </button>
      ))}
    </div>
  )
}

export default function AnkiEditor() {
  const user = useUser().userId
  const toast = useToast()
  const a = useAction()
  const [key, setKey] = useState('')
  const [catalog, setCatalog] = useState<Catalog>()
  const [destination, setDestination] = useState(empty)
  const { modelName, deckName } = destination
  const [mapping, setMapping] = useState<Mapping>()
  const [picker, pick] = useState<Field>()
  const [editing, edit] = useState(false)
  const [tileFormat, setTileFormat] = useState(defaultTileFormat)
  const fields = mapping?.fields ?? []
  const tileFields = fields.filter((f) => f.role === 'kanjiTiles')
  const tileField = tileFields[0]
  const source = (role: Role) => String(fields.find((f) => f.role === role)?.value || '')
  const word = source('word')
  const tileSetupError =
    tileField &&
    (tileFields.length !== 1 ||
      fields.filter((f) => f.role === 'word').length !== 1 ||
      fields.filter((f) => f.role === 'reading').length !== 1)
      ? 'Map exactly one Word or phrase, one Japanese reading and one Kanji tile pool.'
      : ''
  const tiles = analyzeTiles(tileField ? word : '', String(tileField?.value || ''))
  const packed = serializeTiles(tiles, tileFormat)
  const tileSendError = tileField
    ? tileSetupError || tiles.issue || (!source('reading').trim() && 'Enter the Japanese reading.')
    : ''
  const output = (f: Field) => (f.role === 'kanjiTiles' ? packed : f.value)
  const dirty = fields.some((f) => f.value)
  const client = new AnkiConnect(key)
  const firstField = useRef<HTMLFieldSetElement>(null)
  const refresh = async () => {
    const next = catalog ? await client.catalog() : await client.connect()
    if (catalog && catalog.profile !== next.profile)
      throw Error('Profile changed. Switch back in Anki or disconnect first.')
    const choice = catalog ? destination : recall(user, next)
    if (
      catalog &&
      ((modelName && catalog.models[modelName] !== next.models[modelName]) ||
        (deckName && catalog.decks[deckName] !== next.decks[deckName]))
    ) {
      if (!discard()) return
      setMapping(undefined)
      setDestination(empty)
      setCatalog(next)
      throw Error('The deck or note type no longer matches. Choose a destination again.')
    }
    if (choice.modelName) await selectModel(next, choice, fields)
    setCatalog(next)
    setDestination(choice)
  }
  async function selectModel(c: Catalog, choice: Destination, existing: Field[] = []) {
    if (!choice.modelName) {
      setMapping(undefined)
      setDestination(choice)
      return
    }
    const names = await client.fields(choice.modelName)
    const next = loadFields(names, mappingKey(user, c.profile, c.models[choice.modelName]), existing)
    if (
      existing.some((f) => f.value && !names.includes(f.name)) &&
      !window.confirm('Some fields with unsaved content were removed or renamed. Discard those values?')
    )
      return
    const tile = next.fields.find((f) => f.role === 'kanjiTiles')
    const savedFormat = tile && readTileFormat(next.key, tile.name)
    const reviewed = next.reviewed && (!tile || !!savedFormat)
    setMapping({ ...next, reviewed })
    setTileFormat(savedFormat ?? defaultTileFormat)
    edit(!reviewed)
    setDestination(choice)
  }
  function discard() {
    return !dirty || window.confirm('Discard the unsent note?')
  }
  function update(field: Field, partial: Partial<Field>) {
    if (!mapping) return
    a.setError('')
    setMapping({
      ...mapping,
      fields: fields.map((f) => (f.name === field.name ? { ...f, ...partial } : f)),
    })
  }
  function setRole(field: Field, role: Role) {
    const clear =
      !!field.value &&
      (typeof field.value !== 'string' ||
        role === 'audio' ||
        role === 'image' ||
        role === 'blank' ||
        (field.role !== role && (role === 'kanjiTiles' || field.role === 'kanjiTiles')))
    if (clear && !window.confirm('Clear the current value of ' + field.name + '?')) return
    if (mapping && role === 'kanjiTiles' && field.role !== role)
      setTileFormat(readTileFormat(mapping.key, field.name) ?? defaultTileFormat)
    update(field, { role, ...(clear ? { value: '' } : {}) })
  }
  function remember() {
    if (!mapping || !catalog) return
    if (tileSetupError) throw Error(tileSetupError)
    if (tileField) saveTileFormat(mapping.key, tileField.name, tileFormat)
    localStorage.setItem(mapping.key, JSON.stringify(pairs(fields)))
    localStorage.setItem(
      destinationKey(user, catalog.profile),
      JSON.stringify({ modelId: catalog.models[modelName], deckId: catalog.decks[deckName] }),
    )
    setMapping({ ...mapping, reviewed: true, changed: [], removed: [] })
    edit(false)
  }
  async function send() {
    if (!catalog || !mapping || editing || !mapping.reviewed || !deckName || !modelName) return
    const target = {
      ...destination,
      profile: catalog.profile,
      modelId: catalog.models[modelName],
      deckId: catalog.decks[deckName],
      fields: fields.map((f) => f.name),
    }
    if (tileSendError) throw Error(tileSendError)
    const id = await client.send(
      target,
      fields.map((f) => ({
        name: f.name,
        value: output(f),
        ...(f.role === 'kanjiTiles' && tileFormat.separator === 'json'
          ? { format: 'tile-json' as const }
          : {}),
      })),
    )
    setMapping({ ...mapping, fields: fields.map((f) => ({ ...f, value: '' })) })
    toast('Note ' + id + ' added to Anki.')
    requestAnimationFrame(() => firstField.current?.querySelector('textarea')?.focus())
  }
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    const follow = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return
      const link = e.target instanceof Element ? e.target.closest('a[href]') : null
      if (
        link instanceof HTMLAnchorElement &&
        !link.target &&
        link.origin === location.origin &&
        !window.confirm('Discard the unsent note?')
      )
        e.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('click', follow, true)
    return () => {
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('click', follow, true)
    }
  }, [dirty])

  const canSuggest =
    !tileField &&
    fields.some((f) => f.role === 'word') &&
    fields.some((f) => ['meaning', 'example', 'ipa'].includes(f.role))
  const search = picker && {
    word,
    meaning: source('meaning'),
    example: source('example'),
    close: () => pick(undefined),
    saveFile: (file: File) => {
      checkFile(file, picker.role === 'image' ? 'image' : 'audio')
      update(picker, { value: file })
      pick(undefined)
    },
  }
  return (
    <div className="anki-desk">
      <Head
        title="New Anki note"
        label={catalog ? 'Anki Desktop · ' + catalog.profile : 'Desktop · AnkiConnect'}
      >
        {catalog && (
          <>
            <button
              disabled={a.busy}
              onClick={() => {
                if (discard()) {
                  setCatalog(undefined)
                  setDestination(empty)
                  setMapping(undefined)
                  setKey('')
                  a.setError('')
                }
              }}
            >
              Disconnect
            </button>
            <Btn
              tone="plain"
              disabled={a.busy}
              icon={RefreshCw}
              pending={a.active === 'connect'}
              onClick={() => a.run(refresh, 'connect')}
            >
              Refresh Anki
            </Btn>
          </>
        )}
      </Head>
      {!catalog ? (
        <section className="paper pad stack anki-onboard">
          <Link2 size={34} />
          <h2>Use your own note types</h2>
          <p>
            Open Anki Desktop with{' '}
            <a
              href="https://ankiweb.net/shared/info/2055492159"
              target="_blank"
              rel="noopener noreferrer"
            >
              AnkiConnect
            </a>{' '}
            on this computer. Connect to read your decks and fields.
          </p>
          <small>
            Only approve a trusted local origin ({location.origin}). Sending a note writes to your active
            Anki profile, even in demo mode.
          </small>
          <details open={/key/i.test(a.error) || undefined}>
            <summary>
              Using an AnkiConnect API key? <ChevronDown size={16} />
            </summary>
            <Label label="AnkiConnect API key">
              <input
                value={key}
                onChange={(e) => setKey(e.target.value)}
                autoComplete="off"
                disabled={a.busy}
                type="password"
              />
            </Label>
            <small>Kept in this tab only. Never enter your Gemini key here.</small>
          </details>
          <Problem error={a.error} />
          <Btn pending={a.busy} icon={Link2} onClick={() => a.run(refresh, 'connect')}>
            Connect to Anki
          </Btn>
        </section>
      ) : (
        <>
          <fieldset className="anki-controls" disabled={a.busy}>
            <Label label="Anki deck">
              <select
                aria-label="Anki deck"
                value={deckName}
                onChange={(e) => {
                  setDestination({ ...destination, deckName: e.target.value })
                  a.setError('')
                }}
              >
                <option value="">Choose a deck</option>
                {sorted(catalog.decks).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </Label>
            <Label label="Anki note type">
              <select
                aria-label="Anki note type"
                value={modelName}
                onChange={(e) => {
                  const next = e.target.value
                  if (discard())
                    void a.run(() => selectModel(catalog, { ...destination, modelName: next }), 'load')
                }}
              >
                <option value="">Choose a note type</option>
                {sorted(catalog.models).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </Label>
          </fieldset>
          {!mapping ? (
            <section className="paper pad stack">
              <Problem error={a.error} />
              <p role="status">
                {a.busy
                  ? 'Reading fields…'
                  : 'Choose an Anki note type to see its fields. No Flash Go deck required.'}
              </p>
            </section>
          ) : (
            <div className="anki-grid">
              <fieldset ref={firstField} className="paper pad stack anki-form" disabled={a.busy}>
                <div className="row wrap spread">
                  <h2>{editing ? 'Map your fields' : 'Note fields'}</h2>
                  <Btn
                    className="compact"
                    tone={editing ? 'ink' : 'plain'}
                    icon={editing ? Check : Settings2}
                    onClick={() => (editing ? a.run(async () => remember(), 'save') : edit(true))}
                  >
                    {editing ? 'Save mapping' : 'Edit mapping'}
                  </Btn>
                </div>
                {editing && (
                  <small>
                    Choose what each field holds. Manual text is never filled by AI. Saved in this
                    browser for this profile and note type.
                  </small>
                )}
                {editing && !!tileSetupError && <Problem error={tileSetupError} />}
                {!!mapping.removed.length && (
                  <small role="status">Removed or renamed: {mapping.removed.join(', ')}</small>
                )}
                {fields.map((f, i) => (
                  <div className="anki-field" key={f.name}>
                    <div className="row spread wrap">
                      <span id={'anki-label-' + i}>
                        {f.name} {mapping.changed.includes(f.name) && <span className="tag">New</span>}
                      </span>
                      {editing ? (
                        <select
                          value={f.role}
                          aria-label={'Map ' + f.name}
                          onChange={(e) => setRole(f, e.target.value as Role)}
                        >
                          {Object.entries(labels).map(([value, text]) => (
                            <option key={value} value={value}>
                              {text}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <small>{labels[f.role]}</small>
                      )}
                    </div>
                    {f.role === 'blank' ? null : f.role === 'image' || f.role === 'audio' ? (
                      <div className="row wrap">
                        <Btn
                          tone="plain"
                          aria-describedby={'anki-label-' + i}
                          icon={f.role === 'image' ? ImageIcon : Volume2}
                          onClick={() => pick(f)}
                        >
                          {f.role === 'image' ? 'Add image' : 'Find audio'}
                        </Btn>
                        {f.value && (
                          <>
                            <small>{(f.value as File).name}</small>
                            <button
                              aria-label={'Remove ' + f.name}
                              onClick={() => update(f, { value: '' })}
                            >
                              <X size={19} />
                            </button>
                          </>
                        )}
                      </div>
                    ) : f.role === 'kanjiTiles' ? (
                      editing ? (
                        <TileFormatSettings format={tileFormat} change={setTileFormat} />
                      ) : (
                        <KanjiTiles
                          key={JSON.stringify([mapping.key, f.name, word])}
                          name={f.name}
                          draft={String(f.value)}
                          change={(value) => update(f, { value })}
                          format={tileFormat}
                          word={word}
                          tiles={tiles}
                          packed={packed}
                          disabled={a.busy}
                        />
                      )
                    ) : (
                      <textarea
                        id={'anki-field-' + i}
                        aria-label={f.name}
                        value={String(f.value)}
                        rows={1}
                        lang={
                          tileField && (f.role === 'word' || f.role === 'reading') ? 'ja' : undefined
                        }
                        placeholder={i === 0 ? 'Required by Anki' : 'Optional'}
                        onChange={(e) => update(f, { value: e.target.value })}
                      />
                    )}
                  </div>
                ))}
              </fieldset>
              <aside className="stack">
                {canSuggest && !editing && (
                  <Suggestions
                    key={JSON.stringify([modelName, word])}
                    word={word}
                    disabled={a.busy}
                    apply={(s) => setMapping({ ...mapping, fields: fillBlanks(fields, s) })}
                  />
                )}
                <section className="paper pad stack anki-preview">
                  <h2>Field preview</h2>
                  <small>Anki will use your existing card templates and styling.</small>
                  <dl>
                    {fields
                      .filter((f) => output(f))
                      .map((f) => (
                        <div key={f.name}>
                          <dt className="eyebrow">{f.name}</dt>
                          <dd>
                            {f.role === 'kanjiTiles' ? (
                              <code aria-label="Serialized tile field">{packed}</code>
                            ) : typeof f.value === 'string' ? (
                              f.value
                            ) : (
                              <FilePreview file={f.value} />
                            )}
                          </dd>
                        </div>
                      ))}
                  </dl>
                  {!dirty && <p>Your content will appear here as you type.</p>}
                  <Problem error={a.error} />
                  <Btn
                    disabled={
                      a.busy || editing || !mapping.reviewed || !dirty || !deckName || !!tileSendError
                    }
                    pending={a.active === 'send'}
                    onClick={() => a.run(send, 'send')}
                  >
                    Send to Anki
                  </Btn>
                  <small>
                    {editing
                      ? 'Save your field mapping before sending.'
                      : !deckName
                        ? 'Choose a destination deck.'
                        : tileSendError
                          ? tileSendError
                          : 'Target deck: ' + deckName + '. Anki checks duplicates by the first field.'}
                  </small>
                </section>
              </aside>
            </div>
          )}
          {search && picker?.role === 'image' && <ImageSearchPanel {...search} />}
          {search && picker?.role === 'audio' && (
            <AudioDialog close={search.close}>
              <AudioSearchPanel {...search} />
            </AudioDialog>
          )}
        </>
      )}
    </div>
  )
}
