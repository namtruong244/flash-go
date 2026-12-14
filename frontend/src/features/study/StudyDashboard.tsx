import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Plus, Play, SlidersHorizontal, ChevronRight, ChartColumn, Layers } from 'lucide-react'
import { api, useApi, queryClient } from '../../api/client'
import type { Deck, Session, SessionOptions, Today } from '../../api/models'
import {
  Btn,
  Head,
  Label,
  Loading,
  Modal,
  Problem,
  Steps,
  Toggle,
  art,
  cover,
  useAction,
} from '../../design-system'
import { useUser } from '../../app/AuthProvider'
import { outbox } from '../../lib/reviewQueue'
import './StudyDashboard.css'

export const due = (d: Deck) => (d.dueTodayCount || 0) + (d.newTodayCount || 0)
export const elapsed = (ms: number) => Math.floor(ms / 60000) + 'm ' + Math.floor((ms / 1000) % 60) + 's'
export function sessionProgress(s: Pick<Session, 'reviewedCount' | 'currentIndex' | 'totalCards'>) {
  const left = s.totalCards - s.currentIndex
  if (s.reviewedCount > s.currentIndex) {
    return (
      s.reviewedCount +
      (s.reviewedCount === 1 ? ' rating · ' : ' ratings · ') +
      left +
      (left === 1 ? ' card left' : ' cards left')
    )
  }
  return s.currentIndex + ' of ' + s.totalCards + ' reviewed'
}
export function useStudy() {
  const navigate = useNavigate(),
    a = useAction(),
    user = useUser()
  function start(deckId?: string, options: Partial<SessionOptions> = {}, resumeId?: string) {
    return a.run(
      async () => {
        const queue = outbox(user.userId)
        await queue.flush()
        if (queue.events.length) throw Error('Sync pending reviews before starting a session.')
        const body: SessionOptions = {
          mode: 'deck_review',
          deckId,
          autoPlayAudio: user.autoPlayAudio,
          ...options,
        }
        const session = resumeId
          ? await api<Session>('/study/sessions/' + resumeId)
          : await api<Session>('/study/sessions', 'POST', body)
        if (!session.cards?.length)
          throw Error('No cards are due. Adjust your session options or add a new note.')
        queryClient.setQueryData(['/study/sessions/' + session.sessionId], session)
        void queryClient.invalidateQueries({ queryKey: ['/study/today'], refetchType: 'none' })
        navigate('/review/' + session.sessionId)
      },
      resumeId ? 'resume:' + resumeId : 'deck:' + (deckId || ''),
    )
  }
  return { ...a, start }
}
function Limit({
  value,
  change,
  max,
  type,
}: {
  value: number
  change: (n: number) => void
  max: number
  type: 'due' | 'new'
}) {
  return (
    <Label label={type === 'due' ? 'Reviews' : 'New cards'}>
      <select
        aria-label={type === 'due' ? 'Reviews' : 'New cards'}
        value={value}
        onChange={(e) => change(+e.target.value)}
      >
        {Array.from({ length: Math.max(value, max) + 1 }, (_, i) => (
          <option key={i} value={i}>
            {i} {type} {i === 1 ? 'card' : 'cards'}
          </option>
        ))}
      </select>
    </Label>
  )
}
function Options({ deck, onClose }: { deck: Deck; onClose: () => void }) {
  const user = useUser(),
    study = useStudy()
  const [reviews, setReviews] = useState(deck.dueTodayCount),
    [newCount, setNew] = useState(deck.newTodayCount),
    [order, setOrder] = useState<SessionOptions['order']>('mixed'),
    [auto, setAuto] = useState(user.autoPlayAudio)
  return (
    <Modal title="Session options" onClose={onClose}>
      <p>
        {deck.name} · About {Math.ceil((reviews + newCount) / 6)} min
      </p>
      <form
        className="stack session-options"
        onSubmit={(e) => {
          e.preventDefault()
          void study.start(deck.deckId, {
            reviewLimit: reviews,
            newLimit: newCount,
            order,
            autoPlayAudio: auto,
          })
        }}
      >
        <div className="row">
          <Limit type="due" value={reviews} change={setReviews} max={Math.min(2000, deck.cardCount)} />
          <Limit type="new" value={newCount} change={setNew} max={Math.min(500, deck.cardCount)} />
        </div>
        <Label label="Order">
          <select value={order} onChange={(e) => setOrder(e.target.value as SessionOptions['order'])}>
            <option value="reviews_first">Reviews first, then new cards</option>
            <option value="new_first">New cards first</option>
            <option value="mixed">Mixed</option>
          </select>
        </Label>
        <Toggle label="Play audio automatically" value={auto} onChange={setAuto} />
        <Problem error={study.error} />
        <div className="row spread">
          <Btn tone="plain" icon={null} onClick={onClose}>
            Cancel
          </Btn>
          <Btn type="submit" icon={Play} pending={study.busy} disabled={reviews + newCount === 0}>
            Start {reviews + newCount} {reviews + newCount === 1 ? 'card' : 'cards'}
          </Btn>
        </div>
      </form>
    </Modal>
  )
}
export function StudyDashboard() {
  const q = useApi<Today>('/study/today'),
    user = useUser(),
    study = useStudy(),
    navigate = useNavigate(),
    [options, set] = useState(false)
  if (q.error) return <Problem error={q.error} retry={q.refetch} />
  if (!q.data) return <Loading />
  const { primaryDeck: d, otherDecks, resumableSession: resume, todayStats: stats, state } = q.data
  const done = state === 'caught_up' || (!d && !resume)
  const count = resume ? resume.totalCards - resume.currentIndex : d ? due(d) : 0
  const add = () => navigate(d ? '/notes/new?deck=' + d.deckId : '/decks')
  const headline = resume
    ? 'Pick up where you left off.'
    : done
      ? 'You’re caught up.'
      : 'Ready for your next ' + count + ' ' + (count === 1 ? 'card?' : 'cards?')
  return (
    <>
      <Head
        label={
          q.data.dateLabel?.replace(', ', '   /   ') ||
          new Date().toLocaleDateString('en-GB', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            timeZone: user.timezone,
          })
        }
        title={headline}
      >
        <Btn
          tone={done ? 'ink' : 'plain'}
          icon={done ? ChartColumn : Plus}
          onClick={done ? () => navigate('/progress') : add}
        >
          {done ? 'View progress' : 'Add note'}
        </Btn>
      </Head>
      <Problem error={study.error} />
      <section className={'hero paper study-panel' + (done ? ' caught-up' : '')}>
        <div className="stack">
          {done ? (
            <span className="eyebrow">Up next / Tomorrow</span>
          ) : (
            <span className="tag">Due today</span>
          )}
          <h2 className={(resume?.deckName || d?.name || '').length > 16 ? 'long-title' : ''}>
            {resume?.deckName || d?.name || 'Your first deck'}
          </h2>
          <p>
            {resume ? (
              <>
                {sessionProgress(resume)} · About {Math.ceil(count / 6)} min left
              </>
            ) : done ? (
              (stats?.dueTomorrowCount || 0) +
              (stats?.dueTomorrowCount === 1 ? ' card' : ' cards') +
              ' due tomorrow.'
            ) : (
              d && (
                <>
                  {d.dueTodayCount} reviews · {d.newTodayCount} new cards · About {d.estimatedMinutes}{' '}
                  min
                </>
              )
            )}
          </p>
          {done ? (
            <div className="segments completed" aria-hidden="true">
              {Array.from({ length: 20 }, (_, i) => (
                <i className="filled" key={i} />
              ))}
            </div>
          ) : (
            <Steps value={resume?.currentIndex || 0} total={resume?.totalCards || count} />
          )}
          <div className="row wrap">
            {done ? (
              <>
                <Btn onClick={add} icon={Plus}>
                  {d ? 'Add note' : 'Create deck'}
                </Btn>
                <Btn tone="plain" icon={Layers} onClick={() => navigate('/decks')}>
                  Browse decks
                </Btn>
              </>
            ) : (
              <>
                <Btn
                  onClick={() => study.start(d?.deckId, {}, resume?.sessionId)}
                  pending={study.busy}
                  icon={Play}
                >
                  {resume ? 'Resume study' : 'Start review'}
                </Btn>
                <Btn tone="plain" icon={SlidersHorizontal} onClick={() => set(true)}>
                  Session options
                </Btn>
              </>
            )}
          </div>
        </div>
        <img className="cover" src={d ? cover(d) : art(9)} alt="" />
      </section>
      {done && stats && (
        <div className="paper stats">
          {[
            [stats.reviewed + ' / ' + stats.totalGoalCards, 'Cards reviewed'],
            [elapsed(stats.studyTimeMs || 0), 'Time studied'],
            [
              stats.currentStreakDays + (stats.currentStreakDays === 1 ? ' day' : ' days'),
              'Current streak',
            ],
            [
              stats.dueTomorrowCount + (stats.dueTomorrowCount === 1 ? ' card' : ' cards'),
              'Due tomorrow',
            ],
          ].map(([n, label]) => (
            <div key={label}>
              <h2>{n}</h2>
              <small>{label}</small>
            </div>
          ))}
        </div>
      )}
      {!done && (
        <>
          <div className="row spread section-title">
            <h3>{otherDecks?.length ? 'Other decks' : 'Your library'}</h3>
            <Link to="/decks">View all decks →</Link>
          </div>
          <div className="two">
            {!otherDecks?.length && (
              <p>
                <Link to="/decks">Create or import another deck →</Link>
              </p>
            )}
            {(otherDecks || []).map((deck) => (
              <Link key={deck.deckId} to={'/decks/' + deck.deckId} className="row paper mini">
                <img src={cover(deck)} alt="" />
                <div className="grow">
                  <h3>{deck.name}</h3>
                  <small>
                    {deck.nextDueLabel || due(deck) + ' due'} · {deck.cardCount} cards
                  </small>
                </div>
                <ChevronRight size={20} />
              </Link>
            ))}
          </div>
        </>
      )}
      {options &&
        (resume ? (
          <Modal title="Session options" onClose={() => set(false)}>
            <p>
              {resume.deckName} · {sessionProgress(resume)}
            </p>
            <p>
              Your queue is saved. You can change the order and card limits when starting a new session.
            </p>
            <Problem error={study.error} />
            <div className="row spread wrap">
              <Btn tone="plain" icon={null} onClick={() => set(false)}>
                Cancel
              </Btn>
              <Btn
                icon={Play}
                onClick={() => study.start(d?.deckId, {}, resume.sessionId)}
                pending={study.busy}
              >
                Resume study
              </Btn>
            </div>
          </Modal>
        ) : (
          d && <Options deck={d} onClose={() => set(false)} />
        ))}
    </>
  )
}
