import { useState } from 'react'
import { useParams, Link, useSearchParams } from 'react-router-dom'
import { ArrowRight, CalendarClock, History, Repeat } from 'lucide-react'
import { params, useApi, useDecks } from '../../api/client'
import type { Progress as Stats } from '../../api/models'
import { Btn, Chart, Head, Loading, Problem } from '../../design-system'
import { useStudy } from '../study/StudyDashboard'
import { useUser } from '../../app/AuthProvider'

type Log = {
  cardLabel: string
  reviewedAt: string
  reviewEventId: string
  rating: string
  intervalLabel: string
  cardId: string
  noteId: string
  intervalDays: number
}
type Day = { date: string; dayLabel: string; count: number }
type Hard = {
  cardId: string
  noteId: string
  primaryText: string
  secondaryText: string
  fsrs: { lapses: number }
}
export default function Progress() {
  const { section } = useParams(),
    [url, update] = useSearchParams(),
    decks = useDecks()
  const deckId = url.get('deck') || '',
    range = url.get('range') || '7d',
    search = params({ deck: deckId, range })
  const summary = useApi<Stats>('/progress/summary' + params({ deckId, range }), !section)
  const data = summary.data
  const title =
    (
      {
        history: 'Review history',
        difficult: 'Difficult cards',
        upcoming: 'Upcoming reviews',
        timeline: 'Card timeline',
      } as Record<string, string>
    )[section || ''] || 'Progress'
  return (
    <>
      <Head
        label={
          section ? (
            <Link to={'/progress' + search}>← Back to progress</Link>
          ) : (
            data?.rangeLabel || 'Study activity'
          )
        }
        title={title}
      >
        {section !== 'timeline' && (
          <select
            aria-label="Deck"
            value={deckId}
            onChange={(e) => update(params({ deck: e.target.value, range }))}
          >
            <option value="">All decks</option>
            {decks.data?.decks?.map((d) => (
              <option key={d.deckId} value={d.deckId}>
                {d.name}
              </option>
            ))}
          </select>
        )}
        {!section && (
          <select
            aria-label="Date range"
            value={range}
            onChange={(e) => update(params({ deck: deckId, range: e.target.value }))}
          >
            {[7, 30, 90].map((n) => (
              <option key={n} value={n + 'd'}>
                Last {n} days
              </option>
            ))}
          </select>
        )}
      </Head>
      <Problem error={summary.error || decks.error} />
      {!section && summary.isLoading && <Loading />}
      {!section && data && (
        <div className="progress-dashboard">
          <section className="paper stats">
            {[
              [data.reviews, 'Reviews'],
              [data.recallRatePercent + '%', 'Recall rate'],
              [data.studyTimeMinutes + ' min', 'Study time'],
              [data.streakDays + (data.streakDays === 1 ? ' day' : ' days'), 'Streak'],
            ].map(([n, label]) => (
              <div key={label}>
                <h2>{n}</h2>
                <small>{label}</small>
              </div>
            ))}
          </section>
          <section className="paper pad section-title stack">
            <div className="row spread">
              <h3>Daily reviews</h3>
              <p>
                {data.recalledCount} recalled · {data.againCount} again
              </p>
            </div>
            <Chart data={data.dailyBars || []} />
          </section>
          <section className="paper pad reports">
            <h3>Explore</h3>
            <div className="tools">
              <Link to={'/progress/history' + search}>
                <History />
                <div>
                  Review history<small>{data.explore?.reviewsTodayCount} today</small>
                </div>
                <ArrowRight />
              </Link>
              <Link to={'/progress/upcoming' + search}>
                <CalendarClock />
                <div>
                  Upcoming reviews<small>{data.explore?.dueTomorrowCount} tomorrow</small>
                </div>
                <ArrowRight />
              </Link>
              <Link to={'/progress/difficult' + search}>
                <Repeat />
                <div>
                  Difficult cards<small>{data.explore?.difficultTodayCount} to revisit</small>
                </div>
                <ArrowRight />
              </Link>
            </div>
          </section>
        </div>
      )}
      {section === 'history' && <HistoryList key={deckId} deckId={deckId} />}
      {section === 'timeline' && <HistoryList deckId={deckId} id={url.get('card') || ''} />}
      {section === 'difficult' && <Difficult deckId={deckId} />}
      {section === 'upcoming' && <Upcoming deckId={deckId} />}
    </>
  )
}
function HistoryList({ deckId, id }: { deckId: string; id?: string }) {
  const [cursors, paginate] = useState(['']),
    [date, setDate] = useState(''),
    user = useUser()
  const q = useApi<{
    reviews: Log[]
    nextCursor?: string
    preset?: { name: string; desiredRetention: number }
  }>(
    id
      ? '/progress/cards/' + encodeURIComponent(id) + '/timeline'
      : '/progress/history' + params({ date, deckId, cursor: cursors.at(-1), limit: 20 }),
  )
  const rows = q.data?.reviews || []
  return (
    <section className="paper pad stack">
      {id ? (
        <>
          <h3>{rows[0]?.cardLabel}</h3>
          {q.data?.preset && (
            <small>
              {q.data.preset.name} · {Math.round(q.data.preset.desiredRetention * 100)}% target retention
            </small>
          )}
          <div className="row wrap">
            <b>New</b>
            {rows
              .slice()
              .reverse()
              .map((log) => (
                <span
                  className="tag"
                  key={log.reviewEventId}
                  style={{ flexGrow: Math.log2(1 + log.intervalDays) }}
                >
                  {log.intervalLabel}
                </span>
              ))}
            <b>Due</b>
          </div>
        </>
      ) : (
        <div className="row spread">
          <h3>Reviews</h3>
          <input
            type="date"
            aria-label="Filter reviews by date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value)
              paginate([''])
            }}
          />
        </div>
      )}
      <Problem error={q.error} retry={q.refetch} />
      {q.isLoading ? (
        <Loading />
      ) : !rows.length ? (
        <p>No reviews yet.</p>
      ) : (
        rows.map((log) => (
          <div className="line row" key={log.reviewEventId}>
            <small>
              {new Date(log.reviewedAt).toLocaleString('en-GB', { timeZone: user.timezone })}
            </small>
            <strong className="grow">{log.cardLabel}</strong>
            <span className="tag">{log.rating}</span>
            {log.intervalLabel}
            {!id && (
              <Link to={'/progress/timeline' + params({ card: log.cardId, deck: deckId })}>
                Card timeline →
              </Link>
            )}
          </div>
        ))
      )}
      {!id && (
        <div className="row spread">
          <button disabled={cursors.length === 1} onClick={() => paginate(cursors.slice(0, -1))}>
            Previous
          </button>
          <button
            disabled={!q.data?.nextCursor}
            onClick={() => paginate([...cursors, q.data!.nextCursor!])}
          >
            Next
          </button>
        </div>
      )}
    </section>
  )
}
function Difficult({ deckId }: { deckId: string }) {
  const q = useApi<{ cards: Hard[] }>('/progress/difficult' + params({ deckId })),
    study = useStudy()
  const cards = q.data?.cards || []
  return (
    <section className="paper pad stack">
      <div className="row spread">
        <h3>Rated Again today</h3>
        <Btn
          onClick={() => study.start(deckId || undefined, { mode: 'difficult_practice' })}
          disabled={!cards.length || study.busy}
        >
          Practice {cards.length} {cards.length === 1 ? 'card' : 'cards'}
        </Btn>
      </div>
      <Problem error={study.error || q.error} />
      {q.isLoading ? (
        <Loading />
      ) : !cards.length ? (
        <p>No cards to revisit today.</p>
      ) : (
        cards.map((c) => (
          <div key={c.cardId} className="line row">
            <strong>{c.primaryText}</strong>
            <p className="grow">{c.secondaryText}</p>
            <Link to={'/notes/' + c.noteId}>Edit note</Link>
            <Link to={'/progress/timeline?card=' + c.cardId}>Card timeline →</Link>
          </div>
        ))
      )}
    </section>
  )
}
function Upcoming({ deckId }: { deckId: string }) {
  const q = useApi<{
    days: Day[]
    tomorrowByDeck?: { deckId: string; deckName: string; count: number }[]
  }>('/progress/upcoming' + params({ deckId, days: 14 }))
  if (q.error) return <Problem error={q.error} retry={q.refetch} />
  if (!q.data) return <Loading />
  return (
    <section className="paper pad stack">
      <h3>Next 14 days</h3>
      <Chart data={q.data.days.map((d) => ({ label: d.dayLabel, count: d.count }))} />
      <h3>Tomorrow · {q.data.days[1]?.count || 0} cards</h3>
      {q.data.tomorrowByDeck?.map((d) => (
        <Link className="line row spread" key={d.deckId} to={'/decks/' + d.deckId}>
          {d.deckName}
          <strong>{d.count}</strong>
        </Link>
      ))}
    </section>
  )
}
