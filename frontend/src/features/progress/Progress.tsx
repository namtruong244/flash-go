import { useState } from 'react'
import { useParams, Link, useSearchParams } from 'react-router-dom'
import { ArrowRight, CalendarDays, ChevronRight, Pencil, Play } from 'lucide-react'
import { mediaUrl, params, useApi, useDecks } from '../../api/client'
import type { Deck, Progress as Stats, Schemas } from '../../api/models'
import { art, Btn, cover, Head, Loading, Problem } from '../../design-system'
import { useStudy } from '../study/StudyDashboard'
import { useUser } from '../../app/AuthProvider'
import './progress.css'

type Log = Schemas['ReviewHistoryEntry'] & { imageUrl?: string }
type Day = { date: string; count: number }
type Hard = Schemas['DifficultCardsResponse']['cards'][number] & {
  imageUrl?: string
  templateName?: string
}
type RecordData = Schemas['CardTimelineResponse'] &
  Partial<
    Record<
      'imageUrl' | 'primaryText' | 'secondaryText' | 'templateName' | 'noteId' | 'deckId' | 'due',
      string
    >
  >
const perPage = 6

// API date strings are calendar days in the user's time zone. Don't shift
// these already-local dates by applying a second UTC offset.
function calendar(day: string, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) {
  return new Date(day + 'T00:00:00Z').toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' })
}
function period(days: Day[]) {
  if (!days.length) return ''
  const a = days[0].date,
    b = days[days.length - 1].date
  const year = a.slice(0, 4) !== b.slice(0, 4)
  const fmt = (date: string, month: boolean) =>
    new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', {
      timeZone: 'UTC',
      day: 'numeric',
      month: month ? 'long' : undefined,
      year: year ? 'numeric' : undefined,
    })
  return fmt(a, a.slice(0, 7) !== b.slice(0, 7)) + '–' + fmt(b, true)
}
function dateAt(value: string, timeZone: string) {
  const date = new Date(value)
  return {
    key: date.toLocaleDateString('sv-SE', { timeZone }),
    label: date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone }),
    time: date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone }),
    full: date.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone }),
  }
}
function imageFor(decks: Deck[], id: string | undefined, url?: string) {
  const deck = decks.find((d) => d.deckId === id)
  return mediaUrl(url) || (deck ? cover(deck) : art(1))
}

export default function Progress() {
  const { section } = useParams(),
    [url, update] = useSearchParams(),
    decks = useDecks()
  const deckId = url.get('deck') || '',
    range = url.get('range') || '7d',
    search = params({ deck: deckId, range })
  const list = decks.data?.decks || []
  const deckName = list.find((d) => d.deckId === deckId)?.name || 'All decks'
  const selector = (
    <select
      aria-label="Deck"
      title={deckName}
      disabled={decks.isPending}
      value={deckId}
      onChange={(e) => update(params({ deck: e.target.value, range }))}
    >
      <option value="">{decks.isPending ? 'Loading decks…' : 'All decks'}</option>
      {list.map((d) => (
        <option key={d.deckId} value={d.deckId}>
          {d.name}
        </option>
      ))}
    </select>
  )
  const crumb = <Link to={'/progress' + search}>Progress</Link>
  const label = (
    <>
      {crumb} / {selector}
    </>
  )
  return (
    <div className="progress-view">
      <Problem error={decks.error} retry={decks.refetch} />
      {section === 'history' ? (
        <ReviewHistory key={deckId} deckId={deckId} decks={list} label={label} range={range} />
      ) : section === 'timeline' ? (
        <Timeline card={url.get('card') || ''} decks={list} back={crumb} />
      ) : section === 'upcoming' ? (
        <Upcoming key={deckId} deckId={deckId} decks={list} label={label} />
      ) : section === 'difficult' ? (
        <Difficult
          deckId={deckId}
          decks={list}
          label={
            <>
              {crumb} / Rated Again today{deckId && <> / {selector}</>}
            </>
          }
        />
      ) : (
        <Dashboard deckId={deckId} name={deckName} range={range} search={search}>
          {selector}
          <span className="period-select">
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
            <CalendarDays aria-hidden size={20} />
          </span>
        </Dashboard>
      )}
    </div>
  )
}

function Dashboard({
  deckId,
  name,
  range,
  search,
  children,
}: {
  deckId: string
  name: string
  range: string
  search: string
  children: React.ReactNode
}) {
  const summary = useApi<Stats>('/progress/summary' + params({ deckId, range })),
    data = summary.data
  return (
    <>
      <Head
        label={(data ? period(data.dailyBars) : 'Study activity') + '   /   ' + name}
        title={range === '7d' ? 'Your week' : 'Your progress'}
      >
        {children}
      </Head>
      <Problem error={summary.error} retry={summary.refetch} />
      {summary.isPending && <Loading variant="progress" />}
      {data && (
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
                {data.recalledCount} recalled &nbsp; · &nbsp; {data.againCount} rated Again
              </p>
            </div>
            <Bars data={data.dailyBars} weekly={range === '7d'} />
          </section>
          <section className="paper pad reports">
            <h3>Explore</h3>
            <div className="tools">
              {[
                ['history', 'Review history', data.explore.reviewsTodayCount + ' reviews today'],
                ['upcoming', 'Upcoming reviews', data.explore.dueTomorrowCount + ' due tomorrow'],
                [
                  'difficult',
                  'Difficult cards',
                  data.explore.difficultTodayCount + ' rated Again today',
                ],
              ].map(([path, title, subtitle]) => (
                <Link key={path} to={'/progress/' + path + search}>
                  <div>
                    {title}
                    <small>{subtitle}</small>
                  </div>
                  <ChevronRight size={20} />
                </Link>
              ))}
            </div>
          </section>
        </div>
      )}
    </>
  )
}

function Bars({ data, weekly = false }: { data: Day[]; weekly?: boolean }) {
  const max = Math.max(1, ...data.map((d) => d.count))
  const step = data.length <= 14 ? 1 : Math.ceil(data.length / 8)
  return (
    <div className="chart" role="list" aria-label="Reviews by day">
      {data.map(({ date, count }, i) => {
        const label = weekly
          ? calendar(date, { weekday: 'short' }) + ' ' + Number(date.slice(-2))
          : calendar(date)
        return (
          <div key={date} role="listitem" title={label + ': ' + count} aria-label={label + ': ' + count}>
            {step === 1 && <strong>{count}</strong>}
            <i
              style={{
                height: 'max(' + (count ? 4 : 1) + 'px, calc(var(--bar-height) * ' + count / max + '))',
              }}
            />
            {i % step === 0 && <small>{label}</small>}
          </div>
        )
      })}
    </div>
  )
}

type ReportProps = { deckId: string; decks: Deck[]; label: React.ReactNode }
function ReviewHistory({ deckId, decks, label, range }: ReportProps & { range: string }) {
  const [date, setDate] = useState(''),
    [cursors, paginate] = useState(['']),
    user = useUser()
  const q = useApi<{ reviews: Log[]; total?: number; nextCursor?: string }>(
    '/progress/history' + params({ date, deckId, cursor: cursors.at(-1), limit: perPage }),
  )
  const rows = q.data?.reviews || [],
    start = (cursors.length - 1) * perPage
  const today = dateAt(new Date().toISOString(), user.timezone).key
  function filter(value: string) {
    setDate(value)
    paginate([''])
  }
  return (
    <>
      <Head title="Review history" label={label}>
        <label className="btn plain calendar-field">
          <span aria-hidden>
            {date ? calendar(date, { month: 'short', day: 'numeric', year: 'numeric' }) : 'All dates'}
          </span>
          <CalendarDays aria-hidden size={20} />
          <input
            type="date"
            aria-label="Filter reviews by date"
            value={date}
            onChange={(e) => filter(e.target.value)}
          />
        </label>
      </Head>
      <section className="paper review-log" aria-label="Review log">
        <Problem error={q.error} retry={q.refetch} />
        {q.isPending ? (
          <Loading variant="history" />
        ) : !q.data ? null : !rows.length ? (
          <p>No reviews yet.</p>
        ) : (
          <>
            <table>
              <thead>
                <tr className="eyebrow">
                  <th scope="col">Time</th>
                  <th scope="col">Card</th>
                  <th scope="col">Rating</th>
                  <th scope="col">Interval</th>
                  <th scope="col">Next review</th>
                  <th scope="col">
                    <span className="sr-only">Timeline</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((log) => {
                  const reviewed = dateAt(log.reviewedAt, user.timezone),
                    due = dateAt(log.nextFsrs.due, user.timezone)
                  const cardName = log.cardLabel || 'Untitled card'
                  return (
                    <tr key={log.reviewEventId}>
                      <td>
                        <time dateTime={log.reviewedAt} title={reviewed.full}>
                          {!date && <small>{reviewed.label}</small>}
                          {reviewed.time}
                        </time>
                      </td>
                      <td>
                        <div className="row">
                          <img src={imageFor(decks, log.deckId, log.imageUrl)} alt="" />
                          <strong>{cardName}</strong>
                        </div>
                      </td>
                      <td>
                        <span className={'tag ' + log.rating}>{log.rating}</span>
                      </td>
                      <td>{log.intervalLabel}</td>
                      <td>
                        <time dateTime={log.nextFsrs.due} title={due.full}>
                          {due.key === today ? 'Today, ' + due.time : due.label}
                        </time>
                      </td>
                      <td>
                        <Link
                          aria-label={'Card timeline → ' + cardName}
                          to={'/progress/timeline' + params({ card: log.cardId, deck: deckId, range })}
                        >
                          <ChevronRight size={20} />
                        </Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </>
        )}
        <footer className="row spread wrap">
          <span role="status">
            {rows.length > 0 && (
              <>
                {start + 1}–{start + rows.length} {q.data?.total != null ? 'of ' + q.data.total : ''}{' '}
                reviews
              </>
            )}
          </span>
          {date && <button onClick={() => filter('')}>All dates</button>}
          <div className="row wrap">
            {start > 0 && (
              <button aria-label="Previous" onClick={() => paginate(cursors.slice(0, -1))}>
                ← Previous page
              </button>
            )}
            {q.data?.nextCursor && (
              <button aria-label="Next" onClick={() => paginate([...cursors, q.data!.nextCursor!])}>
                Next page&nbsp; →
              </button>
            )}
          </div>
        </footer>
      </section>
    </>
  )
}

function Upcoming({ deckId, decks, label }: ReportProps) {
  const [days, setDays] = useState(14)
  // Day zero in the API includes overdue cards. This forecast starts tomorrow.
  const q = useApi<Schemas['UpcomingReviewsResponse']>(
    '/progress/upcoming' + params({ deckId, days: days + 1 }),
  )
  return (
    <>
      <Head title="Upcoming reviews" label={label}>
        <span className="period-select">
          <select aria-label="Forecast range" value={days} onChange={(e) => setDays(+e.target.value)}>
            {[7, 14, 21, 28].map((n) => (
              <option key={n} value={n}>
                Next {n} days
              </option>
            ))}
          </select>
          <CalendarDays aria-hidden size={20} />
        </span>
      </Head>
      <Problem error={q.error} retry={q.refetch} />
      {q.isPending && <Loading variant="upcoming" />}
      {q.data && (
        <>
          <section className="paper forecast">
            <h3>Cards due by day</h3>
            <p>Future reviews shift as you rate cards.</p>
            <Bars data={q.data.days.slice(1)} />
          </section>
          <section className="tomorrow" aria-label="Due tomorrow">
            {!q.data.tomorrowByDeck?.length ? (
              <p>No cards due tomorrow.</p>
            ) : (
              q.data.tomorrowByDeck.map((d) => (
                <Link className="paper" key={d.deckId} to={'/decks/' + d.deckId}>
                  <img src={imageFor(decks, d.deckId)} alt="" />
                  <div>
                    <span className="eyebrow">Tomorrow</span>
                    <h3>{d.deckName}</h3>
                    <p>
                      {d.count} {d.count === 1 ? 'review' : 'reviews'}
                    </p>
                  </div>
                  <ArrowRight size={20} />
                </Link>
              ))
            )}
          </section>
        </>
      )}
    </>
  )
}

function EditNote({ id }: { id: string }) {
  return (
    <Link to={'/notes/' + id} className="btn plain edit-note">
      Edit note <Pencil size={20} />
    </Link>
  )
}
function Difficult({ deckId, decks, label }: ReportProps) {
  const q = useApi<{ cards: Hard[] }>('/progress/difficult' + params({ deckId })),
    study = useStudy()
  const cards = q.data?.cards || []
  return (
    <>
      <Head title="Cards to revisit" label={label}>
        <Btn
          icon={Play}
          onClick={() => study.start(deckId || undefined, { mode: 'difficult_practice' })}
          pending={study.busy}
          disabled={!cards.length}
        >
          {q.data ? 'Practice ' + cards.length + (cards.length === 1 ? ' card' : ' cards') : 'Practice'}
        </Btn>
      </Head>
      <Problem error={study.error || q.error} retry={study.error ? undefined : q.refetch} />
      <section className="revisit-list">
        {q.isPending ? (
          <Loading variant="difficult" />
        ) : !q.data ? null : !cards.length ? (
          <p>No cards to revisit today.</p>
        ) : (
          cards.map((c) => (
            <article key={c.cardId} className="paper">
              <img src={imageFor(decks, c.deckId, c.imageUrl)} loading="lazy" alt="" />
              <div>
                <span className="eyebrow">{c.templateName || 'Card'}</span>
                <h2>
                  <Link
                    data-long={
                      c.primaryText.length > 9 ||
                      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{5}/u.test(c.primaryText) ||
                      undefined
                    }
                    title="Card timeline"
                    to={'/progress/timeline' + params({ card: c.cardId, deck: deckId })}
                  >
                    {c.primaryText || 'Untitled card'}
                  </Link>
                </h2>
              </div>
              <p>{c.secondaryText}</p>
              <EditNote id={c.noteId} />
            </article>
          ))
        )}
      </section>
    </>
  )
}

// The horizontal gaps follow elapsed time; impose a minimum distance so
// rapid retries can still be read. Long histories scroll inside the axis.
function Spacing({ logs, due }: { logs: Log[]; due?: string }) {
  const { timezone } = useUser()
  const first = logs[logs.length - 1]
  const events: { key: string; at: string; title: string }[] = logs
    .slice()
    .reverse()
    .map((log) => ({ key: log.reviewEventId, at: log.reviewedAt, title: log.rating }))
  if (
    first.prevFsrs.state === 'new' &&
    first.prevFsrs.due &&
    Date.parse(first.prevFsrs.due) <= Date.parse(first.reviewedAt)
  ) {
    events.unshift({ key: 'new', at: first.prevFsrs.due, title: 'New' })
  }
  const elapsed = events.length - 1
  if (due) events.push({ key: 'due', at: due, title: 'Due' })
  const times = events.map((event) => dateAt(event.at, timezone))
  const gaps = events.map((event, i) =>
    Math.max(0, i ? Date.parse(event.at) - Date.parse(events[i - 1].at) : 0),
  )
  const duration = gaps.reduce((total, g) => total + g, 0)
  return (
    <section className="spacing">
      <div className="row spread wrap">
        <h3>Spacing between reviews</h3>
        <p>
          {times[0].label} – {times[times.length - 1].label}
        </p>
      </div>
      <div className="axis-scroller" tabIndex={0} role="region" aria-label="Review spacing by date">
        <ol className="axis">
          {events.map((e, i) => {
            const t = times[i],
              sameDay = times[i - 1]?.key === t.key || times[i + 1]?.key === t.key
            return (
              <li
                key={e.key}
                className={i === elapsed ? 'recent' : i > elapsed ? 'due' : ''}
                style={{ flexGrow: i === 0 ? 0 : duration ? gaps[i] / duration : 1 }}
              >
                <div>
                  <strong>{e.title}</strong>
                  <time dateTime={e.at} title={t.full}>
                    {t.label}
                    {sameDay && <small>{t.time}</small>}
                  </time>
                </div>
              </li>
            )
          })}
        </ol>
      </div>
    </section>
  )
}

function Timeline({ card, decks, back }: { card: string; decks: Deck[]; back: React.ReactNode }) {
  const q = useApi<RecordData>('/progress/cards/' + encodeURIComponent(card) + '/timeline', !!card)
  const { timezone } = useUser(),
    d = q.data,
    latest = d?.reviews[0]
  const deck = decks.find((x) => x.deckId === d?.deckId)
  const due = d?.due ? dateAt(d.due, timezone) : null
  return (
    <>
      <Head
        label={
          <>
            {back} / {deck?.name || 'All decks'}
          </>
        }
        title="Review timeline"
      >
        {d?.noteId && <EditNote id={d.noteId} />}
      </Head>
      <Problem error={q.error} retry={q.refetch} />
      {card && q.isPending && <Loading variant="timeline" />}
      {!card && (
        <p>
          Choose a card from <Link to="/progress/history">review history</Link>.
        </p>
      )}
      {d && (
        <article className="paper timeline">
          <div className="record">
            <img src={imageFor(decks, d.deckId, d.imageUrl)} alt="" />
            <div>
              <span className="eyebrow">{d.templateName || 'Card'}</span>
              <h2 data-long={(d.primaryText || latest?.cardLabel || '').length > 9 || undefined}>
                {d.primaryText || latest?.cardLabel || 'Untitled card'}
              </h2>
              <p>{d.secondaryText}</p>
            </div>
            <aside>
              <span className="eyebrow">Next review</span>
              <h2>
                {due ? (
                  <time title={due.full} dateTime={d.due}>
                    {due.label}
                  </time>
                ) : (
                  'Not due'
                )}
              </h2>
              {due && latest && (
                <p>
                  {d.due === latest.nextFsrs.due
                    ? latest.intervalLabel +
                      ' after ' +
                      latest.rating[0].toUpperCase() +
                      latest.rating.slice(1)
                    : d.due && due.time}
                </p>
              )}
            </aside>
          </div>
          {d.reviews.length ? <Spacing logs={d.reviews} due={d.due} /> : <p>No reviews yet.</p>}
          <footer className="row spread wrap">
            {d.preset && (
              <span>
                <CalendarDays size={20} /> FSRS &nbsp; · &nbsp; {d.preset.name} preset &nbsp; · &nbsp;{' '}
                {Math.round(d.preset.desiredRetention * 100)}% desired retention
              </span>
            )}
            <Link to={'/settings/scheduling' + params({ deck: d.deckId })}>
              Scheduling settings&nbsp; →
            </Link>
          </footer>
        </article>
      )}
    </>
  )
}
