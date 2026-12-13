import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Archive, ArrowRight, Blocks, Ellipsis, NotebookPen, Play, Plus, Upload } from 'lucide-react'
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
  return (
    <Modal title={deck ? 'Deck options' : 'Create deck'} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          void a.run(async () => {
            const saved = await api<Deck>(
              deck ? '/decks/' + deck.deckId : '/decks',
              deck ? 'PATCH' : 'POST',
              { name: name.trim(), defaultNoteTypeId: defaultType, fsrsPresetId: defaultPreset },
            )
            void refresh()
            toast(deck ? 'Deck updated.' : 'Deck created.')
            onClose()
            if (!deck) nav('/decks/' + saved.deckId)
          })
        }}
      >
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
          <select value={defaultType} onChange={(e) => setType(e.target.value)}>
            {types.data?.noteTypes?.map((t) => (
              <option value={t.noteTypeId} key={t.noteTypeId}>
                {t.name}
              </option>
            ))}
          </select>
        </Label>
        <Label label="FSRS preset">
          <select value={defaultPreset} onChange={(e) => setPreset(e.target.value)}>
            {presets.data?.presets?.map((p) => (
              <option value={p.presetId} key={p.presetId}>
                {p.name}
              </option>
            ))}
          </select>
        </Label>
        <Problem error={a.error || types.error || presets.error} />
        <Btn type="submit" disabled={a.busy || !name.trim() || types.isLoading || presets.isLoading}>
          {deck ? 'Save changes' : 'Create deck'}
        </Btn>
      </form>
    </Modal>
  )
}
export function Manage({ deck, onClose }: { deck: Deck; onClose: () => void }) {
  const [mode, set] = useState('manage'),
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
  if (mode === 'edit') return <DeckForm deck={deck} onClose={onClose} />
  if (mode === 'export') return <ImportExportModals deck={deck} onClose={onClose} mode="export" />
  return (
    <Modal
      title={
        mode === 'manage' ? 'Manage deck' : mode === 'archive' ? 'Archive deck?' : 'Move deck to Trash?'
      }
      onClose={onClose}
    >
      <p>
        {deck.name} · {deck.noteCount} notes · {deck.cardCount} cards
      </p>
      {mode === 'manage' ? (
        <>
          <Btn tone="plain" onClick={() => set('edit')}>
            Deck options
          </Btn>
          <Btn tone="plain" onClick={() => set('export')}>
            Export deck
          </Btn>
          <Btn tone="plain" onClick={() => set('archive')}>
            Archive deck
          </Btn>
          <Btn tone="danger" onClick={() => set('trash')}>
            Move to Trash
          </Btn>
        </>
      ) : (
        <>
          <p>
            {mode === 'archive'
              ? 'Hide this deck from study without losing your progress.'
              : 'You can restore the deck, its notes and review history for 30 days.'}
          </p>
          <Problem error={a.error} />
          <div className="row spread">
            <button onClick={onClose}>Cancel</button>
            <Btn tone={mode === 'archive' ? 'ink' : 'danger'} disabled={a.busy} onClick={move}>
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
    a = useAction()
  return (
    <Modal title="Archived decks" onClose={onClose}>
      <Problem error={a.error || q.error} />
      {q.isPending ? (
        <Loading />
      ) : !q.data?.decks?.length ? (
        <p>No archived decks.</p>
      ) : (
        q.data?.decks?.map((d) => (
          <div className="row spread" key={d.deckId}>
            {d.name}
            <Btn
              disabled={a.busy}
              tone="plain"
              onClick={() =>
                a.run(async () => {
                  await api('/decks/' + d.deckId + '/restore', 'POST')
                  await refresh()
                })
              }
            >
              Restore
            </Btn>
          </div>
        ))
      )}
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
                  <Ellipsis />
                </button>
              </div>
              <h2>
                <Link to={'/decks/' + d.deckId}>{d.name}</Link>
              </h2>
              <p>
                {due(d)
                  ? d.dueTodayCount + ' due  ·  ' + d.newTodayCount + ' new'
                  : d.nextDueLabel || 'No cards due'}
              </p>
              {due(d) ? (
                <Btn disabled={study.busy} icon={Play} onClick={() => study.start(d.deckId)}>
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
          <ArrowRight />
        </Link>
        <Link to="/note-types">
          <Blocks />
          Note types
          <ArrowRight />
        </Link>
        <button onClick={() => set('archive')}>
          <Archive />
          Archived decks
          <ArrowRight />
        </button>
      </div>
      {modal === 'create' && <DeckForm onClose={close} />}
      {modal === 'archive' && <Archived onClose={close} />}
      {modal === 'import' && <ImportExportModals mode="import" onClose={close} />}
      {deck && <Manage deck={deck} onClose={close} />}
    </>
  )
}
