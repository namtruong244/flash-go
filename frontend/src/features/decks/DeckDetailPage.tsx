import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Plus, SlidersHorizontal, Play, Ellipsis, Pencil, Upload } from 'lucide-react'
import { useApi } from '../../api/client'
import type { DeckDetail } from '../../api/models'
import { Btn, Chart, Head, Loading, Problem, cover } from '../../design-system'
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
  const add = () => nav('/notes/new?deck=' + id)
  return (
    <>
      <Head
        label={
          <>
            <Link to="/decks">Decks</Link> / {d.noteCount} notes / {d.cardCount} cards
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
      <section className="paper deck-hero">
        <img className="cover" src={cover(d)} alt="" />
        <div className="pad stack">
          <span className="eyebrow">Today’s queue</span>
          <h2>{d.cardCount ? due(d) + ' cards' : 'No cards yet.'}</h2>
          <p>
            {d.cardCount
              ? d.dueTodayCount +
                ' due  ·  ' +
                d.newTodayCount +
                ' new  ·  ' +
                d.estimatedMinutes +
                ' min'
              : 'Write your first note or bring in an existing collection.'}
          </p>
          <div className="row wrap">
            {d.cardCount ? (
              <>
                <Btn icon={Play} disabled={study.busy || !due(d)} onClick={() => study.start(id)}>
                  Start review
                </Btn>
                <Btn tone="plain" onClick={() => nav('/notes?deck=' + id)}>
                  Browse notes
                </Btn>
              </>
            ) : (
              <Btn onClick={add} icon={Plus}>
                Add first note
              </Btn>
            )}
            <Btn onClick={() => set('import')} icon={Upload} tone="plain">
              Import
            </Btn>
            <Btn tone="plain" icon={Ellipsis} onClick={() => set('more')}>
              More
            </Btn>
          </div>
        </div>
      </section>
      <div className="two details">
        <section className="paper stack pad">
          <h3>Recently edited</h3>
          {!d.recentlyEdited?.length ? (
            <p>No recent notes.</p>
          ) : (
            d.recentlyEdited.map((n) => (
              <Link className="row line" to={'/notes/' + n.noteId} key={n.noteId}>
                <strong>{n.primaryText}</strong>
                <div className="grow muted">{n.secondaryText}</div>
                <Pencil size={17} />
              </Link>
            ))
          )}
        </section>
        <section className="paper stack pad">
          <h3>Next 7 days</h3>
          <Chart data={(d.next7Days || []).map((v) => ({ label: v.dayLabel, count: v.count }))} />
        </section>
      </div>
      {modal === 'edit' && <DeckForm deck={d} onClose={close} />}
      {modal === 'more' && <Manage deck={d} onClose={close} />}
      {modal === 'import' && <ImportExportModals mode="import" deck={d} onClose={close} />}
    </>
  )
}
