import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Plus, Play, SlidersHorizontal, ChevronRight } from 'lucide-react'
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
    return a.run(async () => {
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
    })
  }
  return { ...a, start }
}
function Options({ deck, onClose }: { deck: Deck; onClose: () => void }) {
  const user = useUser(),
    study = useStudy()
  const [reviews, setReviews] = useState(deck.dueTodayCount),
    [newCount, setNew] = useState(deck.newTodayCount),
    [order, setOrder] = useState<SessionOptions['order']>('reviews_first'),
    [auto, setAuto] = useState(user.autoPlayAudio)
  return (
    <Modal title="Session options" onClose={onClose}>
      <p>
        {deck.name} · About {deck.estimatedMinutes} minutes
      </p>
      <form
        className="stack"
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
          <Label label="Reviews">
            <input
              required
              type="number"
              min="0"
              max="2000"
              value={reviews}
              onChange={(e) => setReviews(+e.target.value)}
            />
          </Label>
          <Label label="New cards">
            <input
              type="number"
              min="0"
              max="500"
              required
              value={newCount}
              onChange={(e) => setNew(+e.target.value)}
            />
          </Label>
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
          <Btn type="submit" disabled={study.busy || reviews + newCount === 0}>
            Start {reviews + newCount} cards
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
    ? 'Ready to pick up where you left off?'
    : done
      ? 'You’re caught up.'
      : 'Ready for your next ' + count + ' ' + (count === 1 ? 'card?' : 'cards?')
  return (
    <>
      <Head
        label={
          q.data.dateLabel ||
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
          tone="plain"
          icon={done ? undefined : Plus}
          onClick={done ? () => navigate('/progress') : add}
        >
          {done ? 'View progress' : 'Add note'}
        </Btn>
      </Head>
      <Problem error={study.error} />
      <section className="hero paper">
        <div className="stack">
          <span className="tag">
            {resume ? 'Resume study' : done ? 'Up next   /   Tomorrow' : 'Due today'}
          </span>
          <h2>{resume?.deckName || d?.name || 'Your first deck'}</h2>
          <p>
            {resume
              ? sessionProgress(resume)
              : done
                ? (stats?.dueTomorrowCount || 0) + ' cards due tomorrow.'
                : d && (
                    <>
                      {d.dueTodayCount} reviews · {d.newTodayCount} new cards · About{' '}
                      {d.estimatedMinutes} min
                    </>
                  )}
          </p>
          {!done && <Steps value={resume?.currentIndex || 0} total={resume?.totalCards || count} />}
          <div className="row wrap">
            {done ? (
              <>
                <Btn onClick={add} icon={Plus}>
                  {d ? 'Add note' : 'Create deck'}
                </Btn>
                <Btn tone="plain" onClick={() => navigate('/decks')}>
                  Browse decks
                </Btn>
              </>
            ) : (
              <>
                <Btn
                  onClick={() => study.start(d?.deckId, {}, resume?.sessionId)}
                  disabled={study.busy}
                  icon={Play}
                >
                  {resume ? 'Resume study' : 'Start review'}
                </Btn>
                {!resume && (
                  <Btn tone="plain" icon={SlidersHorizontal} onClick={() => set(true)}>
                    Session options
                  </Btn>
                )}
              </>
            )}
          </div>
        </div>
        <img className="cover" src={d ? cover(d) : art(9)} alt="" />
      </section>
      {done && stats && (
        <div className="paper stats">
          {[
            [stats.reviewed, 'Reviews'],
            [elapsed(stats.studyTimeMs || 0), 'Time studied'],
            [stats.currentStreakDays, 'Current streak'],
            [stats.dueTomorrowCount, 'Due tomorrow'],
          ].map(([n, label]) => (
            <div key={label}>
              <h2>{n}</h2>
              <small>{label}</small>
            </div>
          ))}
        </div>
      )}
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
            <ChevronRight />
          </Link>
        ))}
      </div>
      {options && d && <Options deck={d} onClose={() => set(false)} />}
    </>
  )
}
