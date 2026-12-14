import { AudioPreview } from '../../design-system/AudioPreview'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Layers,
  Plus,
  Settings2,
  FilePenLine,
  Sparkles,
  X,
  GripVertical,
  Image as ImageIcon,
  Lightbulb,
  Quote,
  Text,
  Type,
  Volume2,
} from 'lucide-react'
import { api, mediaUrl, params as query, refresh, useApi, useDecks, useTypes } from '../../api/client'
import type { Deck, Field, Gap, Kanji, Media, Note, NoteType, Pin, Values } from '../../api/models'
import { Btn, Head, Label, Loading, Problem, Toggle, useAction, useToast } from '../../design-system'
import { FilePicker } from '../../design-system/controls'
import { accept, upload } from '../../lib/upload'
import { ClozeEditor, KanjiEditor, OcclusionEditor } from './editors/Specialized'
import { ManageFields } from '../studio/ManageFieldsPage'
import { TypeChooser, DiscardDraft } from './TypeChooser'
import './editor.css'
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
    [preserved, preserveType] = useState(''),
    nav = useNavigate()
  const deck =
    decks.data?.decks?.find((d) => d.deckId === (chosen || note.data?.deckId || params.get('deck'))) ||
    decks.data?.decks?.[0]
  const nt =
    types.data?.noteTypes?.find(
      (t) =>
        t.noteTypeId ===
        (note.data?.noteTypeId || preserved || params.get('type') || deck?.defaultNoteTypeId),
    ) || types.data?.noteTypes?.[0]
  if (note.error || types.error || decks.error)
    return (
      <Problem
        error={note.error || types.error || decks.error}
        retry={note.error ? note.refetch : types.error ? types.refetch : decks.refetch}
      />
    )
  if (!types.data || !decks.data || (loading && !note.data)) return <Loading />
  if (!deck)
    return (
      <Head title="Create a deck first." label="New note">
        <Link to="/decks">Go to decks →</Link>
      </Head>
    )
  if (!nt) return <Problem error="No note types available." />
  function chooseType(t: NoteType) {
    preserveType('')
    nav('/notes/new' + query({ deck: deck?.deckId, type: t.noteTypeId }))
  }
  if (!loading && (params.has('choose') || (!params.has('deck') && !params.has('type'))))
    return <TypeChooser types={types.data.noteTypes} deckName={deck.name} choose={chooseType} />
  return (
    <Editor
      key={nt.noteTypeId}
      type={nt}
      deckId={deck.deckId}
      note={note.data}
      decks={decks.data.decks}
      types={types.data.noteTypes}
      chooseDeck={(id) => {
        preserveType(nt.noteTypeId)
        choose(id)
      }}
      chooseType={chooseType}
    />
  )
}
function Editor({
  type,
  deckId,
  note,
  decks,
  types,
  chooseDeck,
  chooseType,
}: {
  type: NoteType
  deckId: string
  note?: Note
  decks: Deck[]
  types: NoteType[]
  chooseDeck: (deck: string) => void
  chooseType: (type: NoteType) => void
}) {
  const [destination, pendingURL] = useState('')
  const [modal, open] = useState<'cancel' | 'choose' | 'fields' | 'add'>()
  const [noteDirty, mark] = useState(false)
  const [layoutDirty, markLayout] = useState(false)
  const dirty = noteDirty || layoutDirty
  const [activeGap, selectGap] = useState(0)
  const [activeLabel, selectLabel] = useState(0)
  useEffect(() => {
    if (!dirty) return
    const prevent = (event: BeforeUnloadEvent) => event.preventDefault()
    // BrowserRouter handles internal links without firing beforeunload.
    // Keep opening a second tab and external links native.
    const follow = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.target ||
        link.hasAttribute('download') ||
        link.origin !== location.origin
      )
        return
      event.preventDefault()
      pendingURL(link.pathname + link.search + link.hash)
      open('cancel')
    }
    window.addEventListener('beforeunload', prevent)
    document.addEventListener('click', follow, true)
    return () => {
      window.removeEventListener('beforeunload', prevent)
      document.removeEventListener('click', follow, true)
    }
  }, [dirty])
  const close = () => {
    pendingURL('')
    open(undefined)
  }
  const cancel = () => nav(destination || '/notes' + query({ deck: deckId }))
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
  )
  const [chainStart, remember] = useState<{ fieldId: string; old: unknown }>()
  const [media, attach] = useState<Media[]>(note?.media || []),
    [search, show] = useState<Field>()
  const audioTrigger = useRef<HTMLButtonElement>(null)
  const audioOpen = search?.type === 'audio'
  const kind = type.kind,
    word = String(values.front || ''),
    meaning = String(values.back || ''),
    exampleField = type.fields.find((f) => /^(example( sentence)?|sentence)$/i.test(f.name.trim())),
    example = String(values.example || (exampleField && values[exampleField.fieldId]) || '')
  const urls = Object.fromEntries(media.map((m) => [m.mediaId, mediaUrl(m.publicUrl)]))
  function update(id: string, value: unknown) {
    mark(true)
    set((v) => ({ ...v, [id]: value }))
  }
  function apply(f: Field, m: Media, chain = false) {
    const old = values[f.fieldId]
    attach((v) => [...v, m])
    update(f.fieldId, m.mediaId)
    show(chain ? type.fields.find((f) => f.type === 'audio') : undefined)
    if (f.type === 'audio') audioTrigger.current?.focus()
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
  const title = note ? 'Edit note' : 'New note'
  function updatePins(next: Pin[]) {
    mark(true)
    if (next.length > pins.length) selectLabel(next.length - 1)
    else if (activeLabel >= next.length) selectLabel(Math.max(0, next.length - 1))
    setPins(next)
  }
  function save() {
    if (layoutDirty) return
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
      mark(false)
      void refresh()
      toast(
        'Note saved. ' + (result.cards?.length ?? 0) + ' cards updated.',
        () => nav('/notes?deck=' + deckId + '&cards=' + result.noteId),
        'View cards',
      )
      nav('/notes?deck=' + deckId)
    }, 'save')
  }
  return (
    <div className={audioOpen ? 'draft draft-audio-open' : 'draft'}>
      <form
        id="note"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
        onChange={() => mark(true)}
      >
        <div className="row spread wrap editor-tools">
          <div className="row wrap">
            <div className="row editor-deck">
              <Layers size={20} />
              <select
                aria-label="Deck"
                title={decks.find((d) => d.deckId === deckId)?.name}
                value={deckId}
                onChange={(e) => chooseDeck(e.target.value)}
              >
                {decks.map((d) => (
                  <option key={d.deckId} value={d.deckId}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <ChevronRight size={17} />
            <span className="eyebrow">Note type</span>
            <button
              type="button"
              className="row current-type"
              disabled={!!note || a.busy}
              onClick={() => open('choose')}
            >
              {type.name}
              {!note && <ChevronDown size={19} />}
            </button>
            <button
              type="button"
              aria-label="Manage fields"
              title="Manage fields"
              disabled={layoutDirty}
              onClick={() => open('fields')}
            >
              <Settings2 size={19} />
            </button>
          </div>
          <div className="row">
            <button type="button" onClick={() => (dirty ? open('cancel') : cancel())}>
              Cancel
            </button>
            <Btn
              type="submit"
              disabled={a.busy || layoutDirty}
              pending={a.active === 'save'}
              icon={Check}
            >
              Save note
            </Btn>
          </div>
        </div>
        <h1 className="draft-index eyebrow row">
          <FilePenLine size={19} />
          {audioOpen && !type.isBuiltIn ? 'Custom note' : title}
        </h1>
        <div className="authoring">
          <section className="note-fields">
            <div className="row spread">
              <h2 className="compact-heading">Note fields</h2>
              <Btn className="compact" disabled={layoutDirty} icon={Plus} onClick={() => open('add')}>
                Add field
              </Btn>
            </div>
            {layoutDirty && (
              <small role="status">
                Save or reset the template before saving this note or editing its fields.
              </small>
            )}
            <Problem error={a.error} />
            <div className="field-scroll">
              {type.fields.map((f) => {
                const editField = () => {
                  const v = values[f.fieldId],
                    text = String(v ?? ''),
                    label = f.name + (f.required ? ' *' : '')
                  const FieldIcon =
                    f.type === 'image'
                      ? ImageIcon
                      : f.type === 'audio'
                        ? Volume2
                        : f.fieldId === 'front'
                          ? Type
                          : f === exampleField || f.fieldId === 'example'
                            ? Quote
                            : /cue|hint/i.test(f.name)
                              ? Lightbulb
                              : Text
                  const decoration = audioOpen ? <FieldIcon size={17} aria-hidden="true" /> : undefined
                  if (kind === 'cloze' && f.fieldId === 'front')
                    return (
                      <ClozeEditor
                        key={f.fieldId}
                        passage={word}
                        change={(text) => update(f.fieldId, text)}
                        gaps={gaps}
                        current={activeGap}
                        set={selectGap}
                        save={(g) => {
                          mark(true)
                          setGaps(g)
                        }}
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
                      <div className="media-field" key={f.fieldId}>
                        <div className="row spread">
                          <span className="eyebrow">
                            {decoration}
                            {label}
                          </span>
                          <button
                            className="find-media"
                            type="button"
                            aria-expanded={k === 'audio' ? search?.fieldId === f.fieldId : undefined}
                            aria-controls={
                              k === 'audio' && search?.fieldId === f.fieldId
                                ? 'note-audio-search'
                                : undefined
                            }
                            onClick={(e) => {
                              if (k === 'audio') audioTrigger.current = e.currentTarget
                              show(f)
                            }}
                          >
                            <Sparkles size={16} /> Find {k === 'image' ? 'images' : 'audio'}
                          </button>
                        </div>
                        <div className="row media-content">
                          {m && k === 'image' && urls[m.mediaId] && <img alt="" src={urls[m.mediaId]} />}
                          {m && k === 'audio' && urls[m.mediaId] && (
                            <AudioPreview compact src={urls[m.mediaId]} />
                          )}
                          <FilePicker
                            kind={audioOpen && !m && k === 'audio' ? 'upload' : k}
                            action={
                              m
                                ? m.filename
                                : k === 'image'
                                  ? 'Choose image'
                                  : audioOpen
                                    ? 'Choose a recording'
                                    : 'Attach audio'
                            }
                            aria-label={f.name}
                            disabled={a.busy}
                            pending={a.active === 'upload:' + f.fieldId}
                            accept={accept[k]}
                            onChange={(e) => {
                              const file = e.target.files?.[0]
                              if (file)
                                void a.run(
                                  async () => apply(f, await upload(k, file)),
                                  'upload:' + f.fieldId,
                                )
                              e.target.value = ''
                            }}
                          />
                          {m && (
                            <button
                              type="button"
                              aria-label={'Remove ' + f.name}
                              onClick={() => update(f.fieldId, '')}
                            >
                              <X size={17} />
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  }
                  return (
                    <Label key={f.fieldId} label={label} decoration={decoration}>
                      {f.type === 'rich_text' ? (
                        <textarea
                          rows={1}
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
                }
                return (
                  <div key={f.fieldId} className="draft-field">
                    <span
                      aria-hidden="true"
                      draggable
                      onDragStart={(e) => e.dataTransfer.setData('text/plain', f.fieldId)}
                    >
                      <GripVertical size={17} />
                    </span>
                    {editField()}
                  </div>
                )
              })}
              {kind === 'image_occlusion' && (
                <OcclusionEditor
                  pins={pins}
                  select={selectLabel}
                  active={activeLabel}
                  save={updatePins}
                />
              )}
              {kind === 'kanji_builder' && (
                <KanjiEditor
                  config={config}
                  reading={String(values.reading || '')}
                  meaning={meaning}
                  save={(k) => {
                    mark(true)
                    setKanji(k)
                  }}
                />
              )}
              <Label label="Tags">
                <input
                  value={tags}
                  placeholder="Separate tags with commas"
                  onChange={(e) => setTags(e.target.value)}
                />
              </Label>
            </div>
            <button
              type="button"
              className="row manage-draft"
              disabled={layoutDirty}
              onClick={() => open('fields')}
            >
              <Settings2 size={17} />
              Manage fields for {type.name}
            </button>
          </section>
        </div>
      </form>
      <Studio
        type={type}
        values={values}
        media={urls}
        onLayoutDirty={markLayout}
        draft={{
          gaps,
          activeGap,
          selectGap,
          pins,
          updatePins,
          activeLabel,
          selectLabel,
          hide,
          toggle: (next) => {
            mark(true)
            toggle(next)
          },
          kanji: config,
        }}
        key={JSON.stringify(type)}
      />
      {modal === 'choose' && (
        <TypeChooser
          types={types}
          deckName={decks.find((d) => d.deckId === deckId)?.name || ''}
          current={type.noteTypeId}
          dirty={dirty}
          close={close}
          choose={(t) => {
            close()
            if (t.noteTypeId !== type.noteTypeId) chooseType(t)
          }}
        />
      )}
      {modal === 'cancel' && <DiscardDraft onClose={close} discard={cancel} />}
      {(modal === 'fields' || modal === 'add') && (
        <ManageFields
          type={type}
          initialMode={modal === 'add' ? 'add' : ''}
          values={values}
          save={() => void refresh()}
          onClose={close}
          setInitialValue={update}
        />
      )}
      {search &&
        (() => {
          const Panel = search.type === 'image' ? ImageSearchPanel : AudioSearchPanel
          return (
            <Panel
              key={search.fieldId}
              word={word}
              meaning={meaning}
              example={example}
              save={(m, chain) => apply(search, m, chain)}
              canChain={type.fields.some((f) => f.type === 'audio')}
              close={() => {
                show(undefined)
                remember(undefined)
                if (search.type === 'audio') audioTrigger.current?.focus()
              }}
            />
          )
        })()}
    </div>
  )
}
