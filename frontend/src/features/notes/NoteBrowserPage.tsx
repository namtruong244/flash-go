import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Search,
  Plus,
  Blocks,
  Pencil,
  Ellipsis,
  ChevronLeft,
  ChevronRight,
  Check,
  Trash2,
  X,
  Image,
} from 'lucide-react'
import type { Notes, Note } from '../../api/models'
import { api, mediaUrl, params, refresh, useApi, useDecks, useTypes } from '../../api/client'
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
import './notes.css'

const pageSize = 6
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
      params({
        deckId: deck,
        q: query,
        tag,
        noteTypeId: type,
        sort,
        cursor: pages.at(-1),
        limit: pageSize,
      }),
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
  const focused = useApi<Note>('/notes/' + encodeURIComponent(focus), !!focus)
  const nt = types.data?.noteTypes?.find((t) => t.noteTypeId === note?.noteTypeId)
  const example = nt?.fields.find((f) => f.name.toLowerCase() === 'example')
  const checked = notes.filter((n) => selected.includes(n.noteId))
  const linked = checked.reduce((sum, n) => sum + n.cardCount, 0)
  const offset = pageSize * (pages.length - 1)
  const total = q.data?.totalMatching || 0
  const countLabel = selected.length + (selected.length === 1 ? ' note' : ' notes')
  return (
    <div className="note-browser">
      <Head
        label={
          <span className="row deck-filter">
            <Link to="/decks">Decks</Link> /
            <select
              aria-label="Filter by deck"
              title={decks.data?.decks?.find((d) => d.deckId === deck)?.name}
              disabled={decks.isPending}
              value={deck}
              onChange={(e) => selectDeck(e.target.value)}
            >
              <option value="">{decks.isPending ? 'Loading decks…' : 'All decks'}</option>
              {decks.data?.decks?.map((d) => (
                <option key={d.deckId} value={d.deckId}>
                  {d.name}
                </option>
              ))}
            </select>
          </span>
        }
        title="Browse notes"
      >
        <Btn tone="plain" icon={Blocks} onClick={() => nav('/note-types')}>
          Note types
        </Btn>
        <Btn icon={Plus} onClick={() => nav('/notes/new' + params({ deck, choose: 1 }))}>
          Add note
        </Btn>
      </Head>
      <section className="paper note-list" aria-label="Note library">
        <div className="filters">
          <div className="icon-input">
            <input
              type="search"
              value={text}
              placeholder="Search words, meanings or tags"
              aria-label="Search notes"
              onChange={(e) => setText(e.target.value)}
            />
            <Search />
          </div>
          <select
            aria-label="Note type"
            disabled={types.isPending}
            value={type}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">{types.isPending ? 'Loading note types…' : 'All types'}</option>
            {types.data?.noteTypes?.map((t) => (
              <option key={t.noteTypeId} value={t.noteTypeId}>
                {t.name}
              </option>
            ))}
          </select>
          <input
            placeholder="Tags"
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
        <Problem
          error={q.error || types.error || decks.error}
          retry={q.error ? q.refetch : types.error ? types.refetch : decks.refetch}
        />
        {q.isPending ? (
          <Loading variant="notes" />
        ) : !q.data ? null : (
          <div className="note-records">
            {selected.length > 0 && (
              <div className="row wrap line">
                <strong className="grow">{selected.length} selected</strong>
                <button onClick={() => set('edit')}>Edit multiple notes</button>
                <button className="danger-text" onClick={() => set('delete')}>
                  Move to Trash
                </button>
              </div>
            )}
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Note records">
              <table>
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Select all shown"
                        disabled={!notes.length}
                        checked={!!notes.length && notes.every((n) => selected.includes(n.noteId))}
                        onChange={(e) => select(e.target.checked ? notes.map((n) => n.noteId) : [])}
                      />
                    </th>
                    <th>Word</th>
                    <th>Meaning</th>
                    <th>Type</th>
                    <th>Next review</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {notes.map((n) => {
                    const image = mediaUrl(n.thumbnailUrl)
                    const title = n.primaryText || n.noteTypeName
                    const active = n.noteId === focus
                    return (
                      <tr key={n.noteId} className={active ? 'picked' : ''}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={'Select ' + title}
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
                          <button
                            className="row text-left"
                            aria-expanded={active}
                            onClick={() => preview(active ? '' : n.noteId)}
                          >
                            {image ? (
                              <img alt="" src={image} />
                            ) : (
                              <span className="note-placeholder">
                                <Image aria-hidden="true" size={20} />
                              </span>
                            )}
                            <strong title={title}>{title}</strong>
                          </button>
                        </td>
                        <td>
                          <span title={n.secondaryText}>{n.secondaryText}</span>
                        </td>
                        <td>{n.noteTypeName}</td>
                        <td>{n.suspended ? 'Suspended' : n.nextReviewLabel}</td>
                        <td>
                          <div className="row">
                            <Link to={'/notes/' + n.noteId} aria-label={'Edit ' + title}>
                              <Pencil size={18} />
                            </Link>
                            <button
                              title="View cards"
                              aria-label={'View cards for ' + title}
                              onClick={() => show(n.noteId)}
                            >
                              <Ellipsis size={20} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {!notes.length && <p className="line">No matching notes.</p>}
            {note && (
              <aside className="note-result">
                {mediaUrl(note.thumbnailUrl) && <img alt="" src={mediaUrl(note.thumbnailUrl)} />}
                <div className="stack grow">
                  <span className="eyebrow">
                    {note.noteTypeName} / {note.cardCount} {note.cardCount === 1 ? 'card' : 'cards'}
                  </span>
                  <h2>{note.primaryText}</h2>
                  <p>
                    {String((example && focused.data?.fields[example.fieldId]) || note.secondaryText)}
                  </p>
                  <div className="row wrap">
                    {note.tags?.map((t) => (
                      <button className="tag" key={t} onClick={() => setTag(t)}>
                        {t}
                      </button>
                    ))}
                    <button onClick={() => show(note.noteId)}>View cards</button>
                  </div>
                </div>
                <Btn icon={Pencil} onClick={() => nav('/notes/' + note.noteId)}>
                  Edit note
                </Btn>
                <button aria-label="Close preview" onClick={() => preview('')}>
                  <X size={20} />
                </button>
              </aside>
            )}
          </div>
        )}
        <div className="row wrap note-pagination">
          <span className="grow muted" role="status">
            {!q.data
              ? null
              : total === 1
                ? '1 matching note'
                : (total ? offset + 1 + '–' + (offset + notes.length) + ' of ' : '') + total + ' notes'}
          </span>
          <Btn
            tone="plain"
            icon={ChevronLeft}
            disabled={pages.length < 2}
            onClick={() => {
              page(pages.slice(0, -1))
              select([])
              preview('')
            }}
          >
            Previous
          </Btn>
          <Btn
            tone="plain"
            icon={ChevronRight}
            disabled={!q.data?.nextCursor}
            onClick={() => {
              page([...pages, q.data!.nextCursor!])
              select([])
              preview('')
            }}
          >
            Next
          </Btn>
        </div>
      </section>
      {view && (
        <Modal
          title="Linked cards"
          onClose={() => {
            show('')
            if (search.has('cards')) nav('/notes' + params({ deck }), { replace: true })
          }}
        >
          <Problem error={detail.error} retry={detail.refetch} />
          {detail.isPending ? (
            <Loading variant="linked" />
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
          title={modal === 'delete' ? 'Delete ' + countLabel + '?' : 'Update ' + countLabel}
          onClose={() => set('')}
        >
          {modal === 'delete' ? (
            <>
              <p className="delete-selection">
                {linked} linked {linked === 1 ? 'card will' : 'cards will'} leave your review queue.
              </p>
              <p>
                You can restore these notes from Trash for 30 days. Their scheduling history will be
                restored too.
              </p>
            </>
          ) : (
            <>
              <p className="update-selection">
                {new Intl.ListFormat('en').format(checked.map((n) => n.primaryText || n.noteTypeName))} ·{' '}
                {linked} {linked === 1 ? 'card' : 'cards'}
              </p>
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
              <Toggle
                label="Suspend from reviews"
                value={suspend ? suspend === 'yes' : checked.every((n) => n.suspended)}
                onChange={(next) => pick(next ? 'yes' : 'no')}
              />
              {checked.some((n) => n.suspended) && checked.some((n) => !n.suspended) && !suspend && (
                <small>Mixed status · unchanged unless you switch.</small>
              )}
            </>
          )}
          <Problem error={a.error} />
          <div className="row spread wrap">
            {modal === 'delete' ? (
              <Btn tone="plain" icon={null} onClick={() => set('')}>
                Cancel
              </Btn>
            ) : (
              <Btn tone="plain" icon={Trash2} onClick={() => set('delete')}>
                Delete notes
              </Btn>
            )}
            <Btn
              tone={modal === 'delete' ? 'danger' : 'ink'}
              disabled={a.busy || (modal !== 'delete' && !(move || tags.trim() || suspend))}
              pending={a.busy}
              onClick={perform}
              icon={modal === 'delete' ? Trash2 : Check}
            >
              {modal === 'delete' ? 'Move to Trash' : 'Apply changes'}
            </Btn>
          </div>
        </Modal>
      )}
    </div>
  )
}
