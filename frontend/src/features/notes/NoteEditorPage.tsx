import { AudioPreview } from '../../design-system/AudioPreview'
import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Check, ChevronDown, Search } from 'lucide-react'
import { api, mediaUrl, refresh, useApi, useDecks, useTypes } from '../../api/client'
import type { Field, Gap, Kanji, Media, Note, NoteType, Pin, Values } from '../../api/models'
import {
  Btn,
  Head,
  Label,
  Loading,
  Modal,
  Problem,
  Toggle,
  useAction,
  useToast,
} from '../../design-system'
import { FilePicker } from '../../design-system/controls'
import { accept, upload } from '../../lib/upload'
import { ClozeEditor, KanjiEditor, OcclusionEditor } from './editors/Specialized'
import { Diff } from '../study/cards/TypeAnswerCardView'
import { Studio } from '../studio/CardLayoutStudio'
import { ImageSearchPanel } from '../ai-assist/ImageSearchPanel'
import { AudioSearchPanel } from '../ai-assist/AudioSearchPanel'
export default function NoteEditorPage() {
  const { id } = useParams(),
    [params] = useSearchParams(),
    decks = useDecks(),
    types = useTypes(),
    loading = id !== 'new'
  const note = useApi<Note>('/notes/' + id, loading),
    [chosen, choose] = useState(''),
    [type, pick] = useState(''),
    [selecting, show] = useState(false)
  const deck =
    decks.data?.decks?.find((d) => d.deckId === (chosen || note.data?.deckId || params.get('deck'))) ||
    decks.data?.decks?.[0]
  const nt =
    types.data?.noteTypes?.find(
      (t) =>
        t.noteTypeId ===
        (type || note.data?.noteTypeId || params.get('type') || deck?.defaultNoteTypeId),
    ) || types.data?.noteTypes?.[0]
  if (note.error || types.error || decks.error)
    return <Problem error={note.error || types.error || decks.error} />
  if (!types.data || !decks.data || (loading && !note.data)) return <Loading />
  if (!deck)
    return (
      <Head title="Create a deck first." label="New note">
        <Link to="/decks">Go to decks →</Link>
      </Head>
    )
  if (!nt) return <Problem error="No note types available." />
  return (
    <>
      <div className="row spread wrap editor-tools">
        <div className="row wrap">
          <select
            aria-label="Deck"
            value={deck.deckId}
            onChange={(e) => {
              choose(e.target.value)
              pick(nt.noteTypeId)
            }}
          >
            {decks.data.decks?.map((d) => (
              <option key={d.deckId} value={d.deckId}>
                {d.name}
              </option>
            ))}
          </select>
          <button className="btn plain" disabled={loading} onClick={() => show(true)}>
            {nt.name}
            <ChevronDown size={18} />
          </button>
        </div>
        <div className="row">
          <Link to={'/notes?deck=' + deck.deckId}>Cancel</Link>
          <Btn type="submit" form="note" icon={Check}>
            Save note
          </Btn>
        </div>
      </div>
      <Editor key={nt.noteTypeId} type={nt} deckId={deck.deckId} note={note.data} />
      {selecting && (
        <Modal title="Choose note type" onClose={() => show(false)}>
          <p>Changing note type will start a new draft.</p>
          <div className="stack scroll-list">
            {types.data.noteTypes.map((t) => (
              <button
                className="row spread"
                key={t.noteTypeId}
                onClick={() => {
                  pick(t.noteTypeId)
                  show(false)
                }}
              >
                {t.name}
                <small>{t.templates.length} templates</small>
              </button>
            ))}
          </div>
          <Link to="/note-types">Manage note types →</Link>
        </Modal>
      )}
    </>
  )
}
function Editor({ type, deckId, note }: { type: NoteType; deckId: string; note?: Note }) {
  const a = useAction(),
    nav = useNavigate(),
    toast = useToast()
  const [values, set] = useState<Values>(note?.fields || {}),
    [tags, setTags] = useState(note?.tags?.join(', ') || '')
  const [gaps, setGaps] = useState<Gap[]>(note?.clozeConfig?.gaps || []),
    [pins, setPins] = useState<Pin[]>(note?.occlusionConfig?.labels || []),
    [hide, toggle] = useState(note?.occlusionConfig?.hideOtherLabels || false)
  const [kanji, setKanji] = useState<Kanji>(
      note?.kanjiConfig || { targetWord: '', distractors: [], targetGlosses: [], shuffleTiles: true },
    ),
    [typed, setTyped] = useState('')
  const [chainStart, remember] = useState<{ fieldId: string; old: unknown }>()
  const [media, attach] = useState<Media[]>(note?.media || []),
    [search, show] = useState<Field>()
  const kind = type.kind,
    word = String(values.front || ''),
    meaning = String(values.back || '')
  const urls = Object.fromEntries(media.map((m) => [m.mediaId, mediaUrl(m.publicUrl)]))
  function update(id: string, value: unknown) {
    set((v) => ({ ...v, [id]: value }))
  }
  function apply(f: Field, m: Media, chain = false) {
    const old = values[f.fieldId]
    attach((v) => [...v, m])
    update(f.fieldId, m.mediaId)
    show(chain ? type.fields.find((f) => f.type === 'audio') : undefined)
    if (chain) remember({ fieldId: f.fieldId, old })
    if (chainStart && f.type === 'audio') {
      const saved = chainStart
      remember(undefined)
      toast('Image and audio applied.', () =>
        set((v) => ({ ...v, [saved.fieldId]: saved.old, [f.fieldId]: old })),
      )
    } else toast(f.name + ' applied.', () => update(f.fieldId, old))
  }
  const config = {
    ...kanji,
    targetWord: word,
    targetGlosses: kanji.targetGlosses.filter((g) => word.includes(g.kanji)),
  }
  const expected = String(values[type.templates[0].typeAnswerFieldId || 'back'] || '')
  function save() {
    void a.run(async () => {
      if (kind === 'cloze' && (!gaps.length || gaps.some((g) => !word.includes(g.answer))))
        throw Error('Add at least one gap. Every gap must appear in your text.')
      if (kind === 'image_occlusion' && (!pins.length || pins.some((p) => !p.text.trim())))
        throw Error('Place and name each label on the image.')
      const fields = Object.fromEntries(
        type.fields
          .map((f) => [f.fieldId, values[f.fieldId]])
          .filter(([, v]) => v !== undefined && v !== '' && v !== null),
      )
      const body = {
        deckId,
        noteTypeId: type.noteTypeId,
        fields,
        tags: tags.split(/[,\s]+/).filter(Boolean),
        ...(kind === 'cloze' && { clozeConfig: { gaps } }),
        ...(kind === 'kanji_builder' && { kanjiConfig: config }),
        ...(kind === 'image_occlusion' && {
          occlusionConfig: { imageMediaId: values.image, hideOtherLabels: hide, labels: pins },
        }),
      }
      const result = await api<Note>(
        note ? '/notes/' + note.noteId : '/notes',
        note ? 'PUT' : 'POST',
        body,
      )
      void refresh()
      toast(
        'Note saved. ' + (result.cards?.length ?? 0) + ' cards updated.',
        () => nav('/notes?deck=' + deckId + '&cards=' + result.noteId),
        'View cards',
      )
      nav('/notes?deck=' + deckId)
    })
  }
  return (
    <div className="authoring">
      <section className="paper pad stack">
        <div className="row spread">
          <h1 className="compact-heading">{note ? 'Edit note' : 'New note'}</h1>
          <span className="tag">{type.name}</span>
        </div>
        <form
          id="note"
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          {type.fields.map((f) => {
            const v = values[f.fieldId],
              text = String(v ?? ''),
              label = f.name + (f.required ? ' *' : '')
            if (kind === 'cloze' && f.fieldId === 'front')
              return (
                <ClozeEditor
                  key={f.fieldId}
                  passage={word}
                  change={(text) => update(f.fieldId, text)}
                  gaps={gaps}
                  save={setGaps}
                />
              )
            if (f.fieldId === 'reverse' && kind === 'basic_optional_reversed')
              return (
                <Toggle
                  key={f.fieldId}
                  label={f.name}
                  value={!!v}
                  onChange={(value) => update(f.fieldId, value ? 'yes' : '')}
                />
              )
            if (f.type === 'image' || f.type === 'audio') {
              const k = f.type,
                m = media.find((m) => m.mediaId === v)
              return (
                <div className="stack media-field" key={f.fieldId}>
                  <div className="row spread">
                    <span className="eyebrow">{label}</span>
                    <button type="button" onClick={() => show(f)}>
                      <Search size={16} /> Find {k === 'image' ? 'images' : 'audio'}
                    </button>
                  </div>
                  {m && (
                    <div className="row">
                      <small className="grow">{m.filename}</small>
                      <button type="button" onClick={() => update(f.fieldId, '')}>
                        Remove
                      </button>
                    </div>
                  )}
                  {m && k === 'audio' && urls[m.mediaId] && (
                    <AudioPreview compact src={urls[m.mediaId]} />
                  )}
                  <FilePicker
                    kind={k}
                    action={k === 'image' ? 'Choose image' : 'Attach audio'}
                    aria-label={f.name}
                    disabled={a.busy}
                    accept={accept[k]}
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) void a.run(async () => apply(f, await upload(k, file)))
                      e.target.value = ''
                    }}
                  />
                </div>
              )
            }
            return (
              <Label key={f.fieldId} label={label}>
                {f.type === 'rich_text' ? (
                  <textarea
                    maxLength={4000}
                    required={f.required}
                    value={text}
                    onChange={(e) => update(f.fieldId, e.target.value)}
                  />
                ) : (
                  <input
                    type={f.type === 'number' ? 'number' : 'text'}
                    required={f.required}
                    step={f.type === 'number' ? 'any' : undefined}
                    maxLength={4000}
                    value={text}
                    onChange={(e) =>
                      update(
                        f.fieldId,
                        f.type === 'number' && e.target.value !== ''
                          ? +e.target.value
                          : f.type === 'list'
                            ? e.target.value.split(',')
                            : e.target.value,
                      )
                    }
                  />
                )}
              </Label>
            )
          })}
          {kind === 'image_occlusion' && (
            <OcclusionEditor
              src={urls[String(values.image)]}
              pins={pins}
              hide={hide}
              save={setPins}
              toggle={toggle}
            />
          )}
          {kind === 'kanji_builder' && (
            <KanjiEditor
              config={config}
              reading={String(values.reading || '')}
              meaning={meaning}
              save={setKanji}
            />
          )}
          {kind === 'type_answer' && (
            <>
              <Label label="Test typing">
                <input value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={4000} />
              </Label>
              {typed && <Diff typed={typed} expected={expected} />}
            </>
          )}
          <Label label="Tags">
            <input
              value={tags}
              placeholder="Separate tags with commas"
              onChange={(e) => setTags(e.target.value)}
            />
          </Label>
          <Problem error={a.error} />
          <Btn disabled={a.busy} type="submit" icon={Check}>
            Save note
          </Btn>
        </form>
      </section>
      <Studio type={type} values={values} media={urls} />
      {search &&
        (() => {
          const Panel = search.type === 'image' ? ImageSearchPanel : AudioSearchPanel
          return (
            <Panel
              word={word}
              meaning={meaning}
              example={String(values.example || '')}
              save={(m, chain) => apply(search, m, chain)}
              canChain={type.fields.some((f) => f.type === 'audio')}
              close={() => {
                show(undefined)
                remember(undefined)
              }}
            />
          )
        })()}
    </div>
  )
}
