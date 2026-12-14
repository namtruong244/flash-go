import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Check,
  ChevronRight,
  Trash2,
  Download,
  ArchiveRestore,
  Undo2,
  Archive,
  ArrowRight,
  Blocks,
  Ellipsis,
  NotebookPen,
  Play,
  Plus,
  Upload,
} from 'lucide-react'
import { api, refresh, useDecks, usePresets, useTypes } from '../../api/client'
import type { Deck } from '../../api/models'
import {
  Btn,
  Head,
  Label,
  Loading,
  Modal,
  Problem,
  cover,
  useAction,
  useToast,
} from '../../design-system'
import { useStudy, due } from '../study/StudyDashboard'
import { ImportExportModals } from './ImportExportModals'
import './Decks.css'

export function DeckForm({ deck, onClose }: { deck?: Deck; onClose: () => void }) {
  const [name, set] = useState(deck?.name || ''),
    [type, setType] = useState(deck?.defaultNoteTypeId || ''),
    [preset, setPreset] = useState(deck?.fsrsPresetId || '')
  const types = useTypes(),
    presets = usePresets(),
    a = useAction(),
    nav = useNavigate(),
    toast = useToast()
  const defaultType =
    type ||
    types.data?.noteTypes?.find((t) => t.kind === 'basic')?.noteTypeId ||
    types.data?.noteTypes?.[0]?.noteTypeId ||
    ''
  const defaultPreset =
    preset ||
    presets.data?.presets?.find((p) => p.isDefault)?.presetId ||
    presets.data?.presets?.[0]?.presetId ||
    ''
  const noteTypeOptions = types.isPending ? (
    <option value="">Loading note types…</option>
  ) : (
    types.data?.noteTypes?.map((t) => (
      <option key={t.noteTypeId} value={t.noteTypeId}>
        {t.name}
      </option>
    ))
  )
  return (
    <Modal title={deck ? 'Deck options' : 'Create deck'} onClose={onClose}>
      <form
        className={'stack deck-dialog ' + (deck ? 'deck-options' : 'deck-create')}
        onSubmit={(e) => {
          e.preventDefault()
          void a.run(async () => {
            const saved = await api<Deck>(
              deck ? '/decks/' + deck.deckId : '/decks',
              deck ? 'PATCH' : 'POST',
              {
                ...(!deck && { name: name.trim() }),
                defaultNoteTypeId: defaultType,
                fsrsPresetId: defaultPreset,
              },
            )
            void refresh()
            toast(deck ? 'Deck updated.' : 'Deck created.')
            onClose()
            if (!deck) nav('/decks/' + saved.deckId)
          })
        }}
      >
        <p>
          {deck
            ? deck.name + '   /   ' + deck.cardCount + (deck.cardCount === 1 ? ' card' : ' cards')
            : 'Choose a name and a default note type.'}
        </p>
        {!deck && (
          <>
            <Label label="Deck name">
              <input
                required
                maxLength={100}
                value={name}
                placeholder="Everyday words"
                onChange={(e) => set(e.target.value)}
              />
            </Label>
            <Label label="Default note type">
              <select
                disabled={types.isPending}
                value={defaultType}
                onChange={(e) => setType(e.target.value)}
              >
                {noteTypeOptions}
              </select>
            </Label>
          </>
        )}
        <Label label="Scheduling preset">
          <select
            aria-label="Scheduling preset"
            disabled={presets.isPending}
            value={defaultPreset}
            onChange={(e) => setPreset(e.target.value)}
          >
            {presets.isPending && <option value="">Loading presets…</option>}
            {presets.data?.presets?.map((p) => (
              <option value={p.presetId} key={p.presetId}>
                {p.name} · {Math.round(p.desiredRetention * 100)}% retention
              </option>
            ))}
          </select>
        </Label>
        {deck && (
          <>
            <Link
              className="deck-action row spread"
              to={'/settings/scheduling?deck=' + encodeURIComponent(deck.deckId)}
            >
              <span>
                <strong>FSRS settings</strong>
                <small>Edit retention and daily limits.</small>
              </span>
              <ChevronRight size={20} />
            </Link>
            <label className="deck-action type-choice">
              <strong>Default note type</strong>
              <select
                aria-label="Default note type"
                disabled={types.isPending}
                value={defaultType}
                onChange={(e) => setType(e.target.value)}
              >
                {noteTypeOptions}
              </select>
              <ChevronRight size={20} aria-hidden="true" />
            </label>
          </>
        )}
        <Problem
          error={a.error || types.error || presets.error}
          retry={a.error ? undefined : types.error ? types.refetch : presets.refetch}
        />
        <div className="dialog-actions row wrap">
          {!deck && (
            <Btn tone="plain" icon={null} onClick={onClose}>
              Cancel
            </Btn>
          )}
          <Btn
            icon={deck ? Check : Plus}
            type="submit"
            pending={a.busy}
            disabled={
              a.busy ||
              !name.trim() ||
              !defaultType ||
              !defaultPreset ||
              types.isPending ||
              presets.isPending
            }
          >
            {deck ? 'Done' : 'Create deck'}
          </Btn>
        </div>
      </form>
    </Modal>
  )
}
export function Manage({ deck, onClose }: { deck: Deck; onClose: () => void }) {
  const [mode, set] = useState('manage'),
    [name, rename] = useState(deck.name),
    a = useAction(),
    nav = useNavigate(),
    toast = useToast()
  const move = () =>
    a.run(async () => {
      await api(
        '/decks/' + deck.deckId + (mode === 'archive' ? '/archive' : ''),
        mode === 'archive' ? 'POST' : 'DELETE',
      )
      void refresh()
      toast(mode === 'archive' ? 'Deck archived.' : 'Deck moved to Trash.')
      onClose()
      nav('/decks')
    })
  if (mode === 'export') return <ImportExportModals deck={deck} onClose={onClose} mode="export" />
  return (
    <Modal
      title={
        mode === 'manage' ? 'Manage deck' : mode === 'archive' ? 'Archive deck?' : 'Move deck to Trash?'
      }
      onClose={onClose}
    >
      {mode === 'manage' ? (
        <form
          className="stack deck-dialog deck-manage"
          onSubmit={(e) => {
            e.preventDefault()
            void a.run(async () => {
              if (name.trim() !== deck.name) {
                await api('/decks/' + deck.deckId, 'PATCH', { name: name.trim() })
                void refresh()
                toast('Deck updated.')
              }
              onClose()
            })
          }}
        >
          <p>
            {deck.name} · {deck.cardCount} {deck.cardCount === 1 ? 'card' : 'cards'}
          </p>
          <Label label="Deck name">
            <input required maxLength={100} value={name} onChange={(e) => rename(e.target.value)} />
          </Label>
          {(
            [
              ['export', 'Export deck', 'Download notes and media.', Download],
              ['archive', 'Archive deck', 'Pause reviews and keep your history.', Archive],
              ['trash', 'Move to Trash', 'Keep for 30 days before permanent deletion.', Trash2],
            ] as const
          ).map(([id, title, help, Icon]) => (
            <button
              type="button"
              key={id}
              disabled={a.busy}
              className="row spread deck-action"
              aria-label={title}
              onClick={() => set(id)}
            >
              <span>
                <strong>{title}</strong>
                <small>{help}</small>
              </span>
              <Icon size={20} />
            </button>
          ))}
          <Problem error={a.error} />
          <div className="dialog-actions row">
            <Btn type="submit" icon={Check} pending={a.busy} disabled={!name.trim()}>
              Save changes
            </Btn>
          </div>
        </form>
      ) : (
        <>
          <p>
            {deck.name} · {deck.noteCount} notes · {deck.cardCount} cards
          </p>
          <p>
            {mode === 'archive'
              ? 'Hide this deck from study without losing your progress.'
              : 'You can restore the deck, its notes and review history for 30 days.'}
          </p>
          <Problem error={a.error} />
          <div className="row spread">
            <button onClick={onClose}>Cancel</button>
            <Btn tone={mode === 'archive' ? 'ink' : 'danger'} pending={a.busy} onClick={move}>
              {mode === 'archive' ? 'Archive deck' : 'Move to Trash'}
            </Btn>
          </div>
        </>
      )}
    </Modal>
  )
}
function Archived({ onClose }: { onClose: () => void }) {
  const q = useDecks('archived'),
    [selected, choose] = useState(''),
    a = useAction()
  const decks = q.data?.decks || []
  const current = decks.find((d) => d.deckId === selected) || decks[0]
  return (
    <Modal title="Archived decks" onClose={onClose}>
      <div className="stack deck-dialog deck-archive">
        <p>Archived decks are excluded from your study queue.</p>
        <Problem error={a.error || q.error} retry={a.error ? undefined : q.refetch} />
        {q.isPending ? (
          <Loading variant="archive" />
        ) : !q.data ? null : !current ? (
          <p>No archived decks.</p>
        ) : (
          <>
            <div className="scroll-list">
              {decks.map((d) => (
                <button
                  key={d.deckId}
                  type="button"
                  className="deck-action row spread"
                  aria-pressed={d.deckId === current.deckId}
                  onClick={() => choose(d.deckId)}
                  disabled={a.busy}
                >
                  <span>
                    <strong>{d.name}</strong>
                    <small>
                      {d.cardCount} {d.cardCount === 1 ? 'card' : 'cards'}
                      {d.archivedAt &&
                        ' · Archived ' +
                          new Date(d.archivedAt).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                          })}
                    </small>
                  </span>
                  {current.deckId === d.deckId && <ArchiveRestore size={20} />}
                </button>
              ))}
            </div>
            <div className="dialog-actions row">
              <Btn
                pending={a.busy}
                icon={Undo2}
                onClick={() =>
                  a.run(async () => {
                    await api('/decks/' + current.deckId + '/restore', 'POST')
                    await refresh()
                  })
                }
              >
                Restore deck
              </Btn>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
export function DeckLibraryPage() {
  const q = useDecks(),
    study = useStudy(),
    nav = useNavigate(),
    [params, query] = useSearchParams()
  const [modal, set] = useState(params.has('import') ? 'import' : ''),
    [deck, choose] = useState<Deck>()
  const close = () => {
    set('')
    choose(undefined)
    if (params.has('import')) query({}, { replace: true })
  }
  if (q.error) return <Problem error={q.error} retry={q.refetch} />
  if (!q.data) return <Loading />
  const decks = q.data.decks || []
  return (
    <>
      <Head
        label={
          decks.length +
          (decks.length === 1 ? ' deck' : ' decks') +
          '   /   ' +
          q.data.totalCards +
          (q.data.totalCards === 1 ? ' card' : ' cards')
        }
        title="Your decks"
      >
        <Btn tone="plain" icon={Upload} onClick={() => set('import')}>
          Import
        </Btn>
        <Btn icon={Plus} onClick={() => set('create')}>
          Create deck
        </Btn>
      </Head>
      <Problem error={study.error} />
      <div className="deck-grid">
        {decks.map((d) => (
          <article key={d.deckId} className="paper deck-card">
            <Link to={'/decks/' + d.deckId} aria-label={'Open deck: ' + d.name}>
              <img alt="" src={cover(d)} />
            </Link>
            <div className="stack">
              <div className="row spread">
                <span className="eyebrow">{d.cardCount} cards</span>
                <button aria-label={'Manage ' + d.name} onClick={() => choose(d)}>
                  <Ellipsis size={20} />
                </button>
              </div>
              <h2 className={d.name.length > 16 ? 'long-title' : ''}>
                <Link to={'/decks/' + d.deckId}>{d.name}</Link>
              </h2>
              <p>
                {due(d)
                  ? d.dueTodayCount + ' due  ·  ' + d.newTodayCount + ' new'
                  : d.nextDueLabel || 'No cards due'}
              </p>
              {due(d) ? (
                <Btn
                  disabled={study.busy}
                  pending={study.active === 'deck:' + d.deckId}
                  icon={Play}
                  onClick={() => study.start(d.deckId)}
                >
                  Study {due(d)} {due(d) === 1 ? 'card' : 'cards'}
                </Btn>
              ) : (
                <Btn tone="plain" onClick={() => nav('/decks/' + d.deckId)}>
                  View deck
                </Btn>
              )}
            </div>
          </article>
        ))}
      </div>
      {!decks.length && (
        <div className="paper pad">
          <h2>Start a new collection.</h2>
          <p>Create a deck to add your first note or import a file.</p>
        </div>
      )}
      <div className="paper tools">
        <Link to="/notes">
          <NotebookPen />
          Browse notes
          <ArrowRight size={20} />
        </Link>
        <Link to="/note-types">
          <Blocks />
          Note types
          <ArrowRight size={20} />
        </Link>
        <button onClick={() => set('archive')}>
          <Archive />
          Archived decks
          <ArrowRight size={20} />
        </button>
      </div>
      {modal === 'create' && <DeckForm onClose={close} />}
      {modal === 'archive' && <Archived onClose={close} />}
      {modal === 'import' && <ImportExportModals mode="import" onClose={close} />}
      {deck && <Manage deck={deck} onClose={close} />}
    </>
  )
}
