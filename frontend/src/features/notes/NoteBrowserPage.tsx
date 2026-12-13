import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Search, Plus, Blocks, Pencil } from 'lucide-react'
import type { Notes, Note } from '../../api/models'
import { api, params, refresh, useApi, useDecks, useTypes } from '../../api/client'
import { Btn, Head, Label, Loading, Modal, Problem, useAction, useToast } from '../../design-system'
export default function NoteBrowser() {
  const [search] = useSearchParams(),
    [deck, selectDeck] = useState(search.get('deck') || ''),
    [text, setText] = useState(''),
    [query, setQuery] = useState(''),
    [tag, setTag] = useState(''),
    [type, choose] = useState(''),
    [sort, setSort] = useState('last_edited')
  const [pages, page] = useState<string[]>(['']),
    [selected, select] = useState<string[]>([]),
    [focus, preview] = useState(''),
    [modal, set] = useState(''),
    [move, setMove] = useState(''),
    [tags, add] = useState(''),
    [suspend, pick] = useState('')
  const decks = useDecks(),
    types = useTypes(),
    nav = useNavigate(),
    a = useAction(),
    toast = useToast()
  useEffect(() => {
    const t = setTimeout(() => setQuery(text), 250)
    return () => clearTimeout(t)
  }, [text])
  useEffect(() => {
    page([''])
    select([])
    preview('')
  }, [query, tag, type, sort, deck])
  const q = useApi<Notes>(
    '/notes' +
      params({ deckId: deck, q: query, tag, noteTypeId: type, sort, cursor: pages.at(-1), limit: 12 }),
  )
  const [view, show] = useState(search.get('cards') || '')
  useEffect(() => {
    show(search.get('cards') || '')
  }, [search])
  const detail = useApi<Note>('/notes/' + encodeURIComponent(view), !!view)
  const notes = q.data?.notes || [],
    note = notes.find((n) => n.noteId === focus)
  const pendingBulk = useRef<{ body: string; key: string } | null>(null)
  function perform() {
    void a.run(async () => {
      const body =
        modal === 'delete'
          ? { deleteToTrash: true }
          : {
              moveToDeckId: move || undefined,
              addTags: tags.split(/[,\s]+/).filter(Boolean),
              suspend: suspend ? suspend === 'yes' : undefined,
            }
      const input = { noteIds: selected, ...body }
      const serialized = JSON.stringify(input)
      if (pendingBulk.current?.body !== serialized) {
        pendingBulk.current = { body: serialized, key: crypto.randomUUID() }
      }
      const r = await api<{ affectedNotes: number }>(
        '/notes/bulk',
        'POST',
        input,
        undefined,
        pendingBulk.current.key,
      )
      pendingBulk.current = null
      toast(r.affectedNotes + (modal === 'delete' ? ' notes moved to Trash.' : ' notes updated.'))
      select([])
      set('')
      page([''])
      add('')
      setMove('')
      pick('')
      void refresh()
    })
  }
  return (
    <>
      <Head
        label={'Decks   /   ' + (decks.data?.decks?.find((d) => d.deckId === deck)?.name || 'All decks')}
        title="Browse notes"
      >
        <Btn tone="plain" icon={Blocks} onClick={() => nav('/note-types')}>
          Note types
        </Btn>
        <Btn icon={Plus} onClick={() => nav('/notes/new' + params({ deck }))}>
          Add note
        </Btn>
      </Head>
      <div className="row wrap filters">
        <div className="grow icon-input">
          <input
            type="search"
            value={text}
            placeholder="Search words, meanings or tags"
            aria-label="Search notes"
            onChange={(e) => setText(e.target.value)}
          />
          <Search />
        </div>
        <select aria-label="Filter by deck" value={deck} onChange={(e) => selectDeck(e.target.value)}>
          <option value="">All decks</option>
          {decks.data?.decks?.map((d) => (
            <option key={d.deckId} value={d.deckId}>
              {d.name}
            </option>
          ))}
        </select>
        <select aria-label="Note type" value={type} onChange={(e) => choose(e.target.value)}>
          <option value="">All types</option>
          {types.data?.noteTypes?.map((t) => (
            <option key={t.noteTypeId} value={t.noteTypeId}>
              {t.name}
            </option>
          ))}
        </select>
        <input
          className="tag-filter"
          placeholder="Tag"
          aria-label="Tag"
          value={tag}
          onChange={(e) => setTag(e.target.value)}
        />
        <select aria-label="Sort notes" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="last_edited">Last edited</option>
          <option value="word_asc">Word A–Z</option>
          <option value="next_review">Next review</option>
        </select>
      </div>
      <Problem error={q.error || types.error || decks.error} retry={q.refetch} />
      {q.isLoading ? (
        <Loading />
      ) : (
        <div className="row align-top">
          <div className="paper pad grow table-wrap">
            {selected.length > 0 && (
              <div className="row line">
                <strong className="grow">{selected.length} selected</strong>
                <button onClick={() => set('edit')}>Edit multiple notes</button>
                <button className="danger-text" onClick={() => set('delete')}>
                  Move to Trash
                </button>
              </div>
            )}
            <table>
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Select all shown"
                      checked={!!notes.length && notes.every((n) => selected.includes(n.noteId))}
                      onChange={(e) => select(e.target.checked ? notes.map((n) => n.noteId) : [])}
                    />
                  </th>
                  <th>Word</th>
                  <th>Meaning</th>
                  <th>Note type</th>
                  <th>Cards</th>
                  <th>Next review</th>
                  <th>Edit</th>
                </tr>
              </thead>
              <tbody>
                {notes.map((n) => (
                  <tr key={n.noteId} className={n.noteId === focus ? 'picked' : ''}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={'Select ' + n.primaryText}
                        checked={selected.includes(n.noteId)}
                        onChange={(e) =>
                          select(
                            e.target.checked
                              ? [...selected, n.noteId]
                              : selected.filter((s) => s !== n.noteId),
                          )
                        }
                      />
                    </td>
                    <td>
                      <button className="text-left" onClick={() => preview(n.noteId)}>
                        <strong>{n.primaryText || n.noteTypeName}</strong>
                      </button>
                    </td>
                    <td>{n.secondaryText}</td>
                    <td>{n.noteTypeName}</td>
                    <td>{n.cardCount}</td>
                    <td>{n.suspended ? 'Suspended' : n.nextReviewLabel}</td>
                    <td>
                      <Link to={'/notes/' + n.noteId} aria-label={'Edit ' + n.primaryText}>
                        <Pencil size={17} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!notes.length && <p className="line">No matching notes.</p>}
            <div className="row section-title">
              <small className="grow">
                {q.data?.totalMatching || 0} notes · Page {pages.length}
              </small>
              <button
                disabled={pages.length < 2}
                onClick={() => {
                  page(pages.slice(0, -1))
                  select([])
                }}
              >
                Previous
              </button>
              <button
                disabled={!q.data?.nextCursor}
                onClick={() => {
                  page([...pages, q.data!.nextCursor!])
                  select([])
                }}
              >
                Next
              </button>
            </div>
          </div>
          {note && (
            <aside className="paper pad stack preview-pane">
              <button onClick={() => preview('')}>Close preview</button>
              <span className="eyebrow">
                {note.noteTypeName} · {note.cardCount} linked cards
              </span>
              <h2>{note.primaryText}</h2>
              <p>{note.secondaryText}</p>
              <div className="row wrap">
                {note.tags?.map((t) => (
                  <button className="tag" key={t} onClick={() => setTag(t)}>
                    {t}
                  </button>
                ))}
              </div>
              <button onClick={() => show(note.noteId)}>View cards</button>
              <Btn onClick={() => nav('/notes/' + note.noteId)}>Edit note</Btn>
            </aside>
          )}
        </div>
      )}
      {view && (
        <Modal
          title="Linked cards"
          onClose={() => {
            show('')
            if (search.has('cards')) nav('/notes' + params({ deck }), { replace: true })
          }}
        >
          <Problem error={detail.error} />
          {detail.isLoading ? (
            <Loading />
          ) : (
            detail.data?.cards?.map((card, i) => (
              <div key={card.cardId} className="row spread line">
                <strong>Card {i + 1}</strong>
                <Link to={'/progress/timeline?card=' + encodeURIComponent(card.cardId)}>
                  Card timeline →
                </Link>
              </div>
            ))
          )}
        </Modal>
      )}
      {modal && (
        <Modal
          title={modal === 'delete' ? 'Delete notes?' : 'Edit multiple notes'}
          onClose={() => set('')}
        >
          <p>
            {selected.length} selected notes ·{' '}
            {notes.filter((n) => selected.includes(n.noteId)).reduce((sum, n) => sum + n.cardCount, 0)}{' '}
            linked cards.{' '}
            {modal === 'delete' ? 'Notes and linked cards can be restored for 30 days.' : ''}
          </p>
          {modal !== 'delete' && (
            <>
              <Label label="Move to deck">
                <select value={move} onChange={(e) => setMove(e.target.value)}>
                  <option value="">Do not move</option>
                  {decks.data?.decks?.map((d) => (
                    <option key={d.deckId} value={d.deckId}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </Label>
              <Label label="Add tags">
                <input value={tags} onChange={(e) => add(e.target.value)} />
              </Label>
              <Label label="Study status">
                <select value={suspend} onChange={(e) => pick(e.target.value)}>
                  <option value="">No change</option>
                  <option value="yes">Suspend</option>
                  <option value="no">Unsuspend</option>
                </select>
              </Label>
            </>
          )}
          <Problem error={a.error} />
          <Btn
            tone={modal === 'delete' ? 'danger' : 'ink'}
            disabled={a.busy || (modal !== 'delete' && !(move || tags.trim() || suspend))}
            onClick={perform}
          >
            {modal === 'delete' ? 'Move to Trash' : 'Save changes'}
          </Btn>
        </Modal>
      )}
    </>
  )
}
