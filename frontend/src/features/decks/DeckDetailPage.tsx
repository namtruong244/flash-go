import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Plus, SlidersHorizontal, Play, Ellipsis, Pencil, Upload, NotebookPen, Image } from 'lucide-react'
import { mediaUrl, useApi } from '../../api/client'
import type { DeckDetail } from '../../api/models'
import { Btn, Chart, Head, Loading, Problem, cover, art } from '../../design-system'
import { useStudy, due } from '../study/StudyDashboard'
import { ImportExportModals } from './ImportExportModals'
import { DeckForm, Manage } from './DeckLibraryPage'
export function DeckDetailPage() {
  const { id } = useParams(),
    q = useApi<DeckDetail>('/decks/' + id),
    nav = useNavigate(),
    study = useStudy(),
    [modal, set] = useState('')
  const close = () => set('')
  if (q.error) return <Problem error={q.error} retry={q.refetch} />
  if (!q.data) return <Loading />
  const d = q.data
  const empty = d.noteCount === 0
  // Personalize short, unambiguous vocabulary names without guessing at
  // singular forms of free-form or non-English deck titles.
  const vocabulary = d.name
    .trim()
    .toLowerCase()
    .match(/^([a-z]{1,9} )?(phrase|word|verb|idiom|term)s$/)
  const noun = vocabulary?.[2] || 'note'
  const add = () => nav('/notes/new?deck=' + id)
  return (
    <>
      <Head
        label={
          <>
            <Link to="/decks">Decks</Link>
            {'   /   '}
            {d.noteCount} {d.noteCount === 1 ? 'note' : 'notes'}
            {!empty && '   /   ' + d.cardCount + (d.cardCount === 1 ? ' card' : ' cards')}
          </>
        }
        title={d.name}
      >
        <Btn tone="plain" icon={SlidersHorizontal} onClick={() => set('edit')}>
          Deck options
        </Btn>
        <Btn icon={Plus} onClick={add}>
          Add note
        </Btn>
      </Head>
      <Problem error={study.error} />
      {empty ? (
        <section className="paper deck-hero first-note">
          <div className="pad stack">
            <span className="eyebrow">New deck</span>
            <h2>
              Add your first
              <br />
              {vocabulary?.[1]}
              {noun}.
            </h2>
            <p>Start with one {noun} and its meaning, or import several notes from a file.</p>
            <div className="row wrap">
              <Btn onClick={add} icon={Plus}>
                Add first note
              </Btn>
              <Btn onClick={() => set('import')} icon={Upload} tone="plain">
                Import
              </Btn>
            </div>
          </div>
          <img className="cover" alt="" src={d.coverUrl ? cover(d) : art(9)} />
        </section>
      ) : (
        <>
          <section className="paper deck-hero deck-queue">
            <img className="cover" src={cover(d)} alt="" />
            <div className="pad stack">
              <span className="eyebrow">Today’s queue</span>
              <h2>
                {due(d)} {due(d) === 1 ? 'card' : 'cards'}
              </h2>
              <p>
                {d.dueTodayCount} due · {d.newTodayCount} new · {d.estimatedMinutes} min
              </p>
              <div className="row wrap">
                <Btn icon={Play} pending={study.busy} disabled={!due(d)} onClick={() => study.start(id)}>
                  Start review
                </Btn>
                <Btn tone="plain" icon={NotebookPen} onClick={() => nav('/notes?deck=' + id)}>
                  Browse notes
                </Btn>
                <Btn tone="plain" icon={Ellipsis} onClick={() => set('more')}>
                  More
                </Btn>
              </div>
            </div>
          </section>
          <div className="two details">
            <section className="paper stack pad">
              <div className="row spread">
                <h3>Recently edited</h3>
                <button className="row note-import" onClick={() => set('import')}>
                  Import
                  <Upload size={17} />
                </button>
              </div>
              {!d.recentlyEdited?.length ? (
                <p>No recent notes.</p>
              ) : (
                d.recentlyEdited.map((n) => {
                  const image = mediaUrl(n.thumbnailUrl)
                  return (
                    <Link className="row line" to={'/notes/' + n.noteId} key={n.noteId}>
                      {image ? (
                        <img className="recent-thumb" alt="" src={image} />
                      ) : (
                        <span className="recent-thumb empty-thumb" aria-hidden="true">
                          <Image size={20} />
                        </span>
                      )}
                      <strong>{n.primaryText || n.noteTypeName}</strong>
                      <div className="grow muted">{n.secondaryText}</div>
                      <Pencil size={17} />
                    </Link>
                  )
                })
              )}
            </section>
            <section className="paper stack pad">
              <h3>Next 7 days</h3>
              <Chart
                data={(d.next7Days || []).map((v) => ({
                  label: v.dayLabel.slice(0, 2),
                  count: v.count,
                }))}
              />
            </section>
          </div>
        </>
      )}
      {modal === 'edit' && <DeckForm deck={d} onClose={close} />}
      {modal === 'more' && <Manage deck={d} onClose={close} />}
      {modal === 'import' && <ImportExportModals mode="import" deck={d} onClose={close} />}
    </>
  )
}
