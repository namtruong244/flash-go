import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, Link } from 'react-router-dom'
import { Bookmark, Keyboard, Layers, Pause, Undo2, Volume2, ArrowLeft } from 'lucide-react'
import { api, mediaUrl, preload, queryClient, useApi } from '../../api/client'
import type { Card, Session } from '../../api/models'
import { Btn, FolderCard, Loading, Modal, Problem, Steps, useAction } from '../../design-system'
import { useUser } from '../../app/AuthProvider'
import { outbox, useOutbox } from '../../lib/reviewQueue'
import { useReviewShortcuts } from '../../lib/useReviewShortcuts'
import { SessionComplete, type Summary } from './SessionComplete'
import { sessionProgress } from './StudyDashboard'
import { BasicCardView } from './cards/BasicCardView'
import { ClozeCardView } from './cards/ClozeCardView'
import { KanjiBuilderCardView } from './cards/KanjiBuilderCardView'
import { TypeAnswerCardView } from './cards/TypeAnswerCardView'
import { ImageOcclusionCardView } from './cards/ImageOcclusionCardView'

const ratings = ['again', 'hard', 'good', 'easy'] as const
type Bundle = Session & { sessionSummary?: Summary }
export default function ReviewRunner() {
  const { id } = useParams(),
    key = '/study/sessions/' + id,
    user = useUser(),
    sync = useOutbox(user.userId)
  const q = useApi<Bundle>(key, !sync.count || Boolean(queryClient.getQueryData([key])))
  useEffect(
    () => () => {
      queryClient.removeQueries({ queryKey: [key] })
    },
    [key],
  )
  if (q.error) return <Problem error={q.error} retry={q.refetch} />
  if (!q.data) return <Loading />
  return <Run key={q.data.sessionId} initial={q.data} />
}
function Face({ card, answer, check }: { card: Card; answer: boolean; check: () => void }) {
  if (card.clozePayload) return <ClozeCardView card={card} answer={answer} check={check} />
  if (card.occlusionPayload) return <ImageOcclusionCardView card={card} answer={answer} />
  if (card.kanjiPayload) return <KanjiBuilderCardView card={card} answer={answer} />
  if (card.noteTypeKind === 'type_answer' || card.template?.typeAnswerFieldId)
    return <TypeAnswerCardView card={card} answer={answer} check={check} />
  return <BasicCardView card={card} answer={answer} />
}
function Run({ initial }: { initial: Bundle }) {
  const [s, set] = useState(initial),
    [answer, show] = useState(false),
    [paused, pause] = useState(false),
    [summary, finish] = useState<Summary | undefined>(s.sessionSummary)
  const started = useRef(performance.now()),
    media = useRef<HTMLAudioElement | null>(null),
    lastQueued = useRef<string | null>(null),
    preloaded = useRef<ReturnType<typeof preload>>([])
  const user = useUser(),
    a = useAction(),
    nav = useNavigate(),
    box = outbox(user.userId),
    sync = useOutbox(user.userId)
  const key = '/study/sessions/' + s.sessionId,
    idx = s.currentIndex,
    card = s.cards[idx]
  const audio = mediaUrl(card?.media?.find((m) => m.kind === 'audio')?.publicUrl)
  useEffect(() => {
    // Retrying changes the order, not the set of media to cache.
    preloaded.current = preload(initial.cards.flatMap((c) => c.mediaUrls || []))
  }, [initial.cards])
  useEffect(() => {
    started.current = performance.now()
    if (!audio) return
    const player = new Audio(audio)
    media.current = player
    if (s.autoPlayAudio) void player.play().catch(() => {})
    return () => {
      player.pause()
      media.current = null
    }
  }, [s.reviewedCount, audio, s.autoPlayAudio])
  function replay() {
    const p = media.current
    if (p) {
      p.currentTime = 0
      void p.play().catch(() => a.setError('Audio is not available.'))
    }
  }
  function toggle() {
    show((previous) => !previous)
  }
  function bookmark() {
    void a.run(async () => {
      const next = !card.bookmarked
      await api('/cards/' + card.cardId + '/bookmark', 'PUT', { bookmarked: next })
      set((v) => ({
        ...v,
        cards: v.cards.map((c) => (c.cardId === card.cardId ? { ...c, bookmarked: next } : c)),
      }))
    })
  }
  function change(job: 'pause' | 'undo') {
    void a.run(async () => {
      await box.flush()
      if (box.events.length) throw Error('Sync pending reviews to continue.')
      if (job === 'pause') {
        await api(key + '/pause', 'POST', { studyTimeMs: s.studyTimeMs })
        void queryClient.invalidateQueries({ queryKey: ['/study/today'] })
        nav('/', { replace: true })
        return
      }
      const updated = await api<Bundle>(key + '/undo', 'POST')
      set(updated)
      lastQueued.current = null
      show(false)
    })
  }
  function rate(i: number) {
    if (!answer || !card || card.pendingPreview || a.busy || sync.error) return
    const lock = card.cardId + ':' + s.reviewedCount
    if (lastQueued.current === lock) return
    lastQueued.current = lock
    const durationMs = Math.max(0, Math.min(600000, Math.round(performance.now() - started.current)))
    const rating = ratings[i]
    const requeue = card.requeueRatings?.includes(rating)
    try {
      const eventId = crypto.randomUUID()
      box.push(
        {
          sessionId: s.sessionId,
          reviewEventId: eventId,
          cardId: card.cardId,
          expectedCardEventId: card.cardEventId,
          expectedRequeue: requeue,
          rating,
          durationMs,
        },
        (r) => {
          if (r.completed && r.sessionSummary) finish(r.sessionSummary as unknown as Summary)
          else if (r.requeueCard) {
            // The face already moved locally. Replace only this occurrence's
            // preview; an ACK must not append a duplicate or reset the input.
            const refreshed = r.requeueCard
            set((v) => ({
              ...v,
              cards: v.cards.map((c) =>
                c.cardEventId === eventId ? { ...refreshed, bookmarked: c.bookmarked } : c,
              ),
            }))
          } else if (requeue) {
            // A duplicate was superseded in another tab while offline.
            a.setError('This retry changed elsewhere. Reload to refresh the queue.')
          }
        },
      )
      set((v) => ({
        ...v,
        // Keep a bounded queue and show the next question immediately,
        // including a one-card retry. Wait for its authoritative intervals
        // only if the same card is flipped before its previous ACK arrives.
        cards: requeue
          ? [
              ...v.cards.slice(0, idx),
              ...v.cards.slice(idx + 1),
              { ...v.cards[idx], cardEventId: eventId, pendingPreview: true },
            ]
          : v.cards,
        currentIndex: requeue ? idx : idx + 1,
        reviewedCount: v.reviewedCount + 1,
        studyTimeMs: v.studyTimeMs + durationMs,
        canUndo: true,
      }))
      show(false)
      a.setError('')
    } catch {
      lastQueued.current = null
      a.setError('Cannot save a review in this browser. Check available storage.')
    }
  }
  useReviewShortcuts(Boolean(card && !paused && !summary && !a.busy), {
    toggle,
    pause: () => pause(true),
    bookmark,
    undo: () => {
      if (s.canUndo) change('undo')
    },
    replay,
    rate,
  })
  if (summary) return <SessionComplete summary={summary} />
  if (!card)
    return (
      <div className="paper pad section-title">
        <h1 className="compact-heading">
          {sync.count ? 'Saving your reviews…' : 'No remaining cards.'}
        </h1>
        <Link to="/">Back to Study →</Link>
      </div>
    )
  return (
    <>
      <div className="row spread session-info">
        <strong className="compact-heading">
          <Layers size={20} /> {s.deckName}
        </strong>
        <small>
          {card.templateName} · {card.ordinal} of {card.siblingCount}{' '}
          {card.siblingCount === 1 ? 'card' : 'cards'}
        </small>
        <div className="row">
          <small>{sessionProgress(s)}</small>
          <Steps value={idx} total={s.totalCards} />
        </div>
      </div>
      <Problem error={a.error} />
      <section className="review">
        <FolderCard title={card.noteTypeName || 'Field notes'}>
          <div className="row card-tools">
            {audio && (
              <button aria-label="Replay audio" onClick={replay}>
                <Volume2 />
              </button>
            )}
            <button aria-label="Bookmark" aria-pressed={card.bookmarked} onClick={bookmark}>
              <Bookmark fill={card.bookmarked ? 'currentColor' : 'none'} />
            </button>
            <button
              aria-label="Undo last rating"
              disabled={!s.canUndo || a.busy}
              onClick={() => change('undo')}
            >
              <Undo2 />
            </button>
          </div>
          <Face
            key={card.cardId + ':' + s.reviewedCount}
            card={card}
            answer={answer}
            check={() => show(true)}
          />
          {answer && (
            <button onClick={toggle} className="back">
              <ArrowLeft size={17} /> Back to question
            </button>
          )}
        </FolderCard>
      </section>
      {!answer ? (
        <div className="paper pad row spread controls">
          <Btn tone="plain" icon={Pause} onClick={() => pause(true)}>
            Pause
          </Btn>
          {user.showKeyboardHints && (
            <p>
              <Keyboard />{' '}
              {card.kanjiPayload
                ? '1–8 to pick tiles'
                : card.noteTypeKind === 'type_answer'
                  ? 'Enter to check your answer'
                  : card.clozePayload?.gaps?.find((g) => g.gapIndex === card.clozePayload?.gapIndex)
                        ?.choices?.length
                    ? '1–4 to choose an answer'
                    : 'Space to reveal the answer'}
            </p>
          )}
          <Btn onClick={toggle}>
            {card.noteTypeKind === 'type_answer' || card.kanjiPayload ? 'Check answer' : 'Show answer'}
          </Btn>
        </div>
      ) : (
        <>
          <div className="row spread">
            <h2 className="compact-heading">How well did you remember?</h2>
            <small role="status">
              {card.pendingPreview
                ? sync.error
                  ? 'Reconnect and sync to rate this retry.'
                  : 'Updating intervals…'
                : 'FSRS · Next review'}
            </small>
          </div>
          <div className="ratings">
            {ratings.map((r, i) => {
              const preview = card.pendingPreview ? undefined : card.intervalPreviews?.[r]
              return (
                <button
                  disabled={a.busy || !!sync.error || card.pendingPreview}
                  key={r}
                  title={
                    preview && card.requeueRatings?.includes(r)
                      ? 'Returns this session. A short step may be shown early.'
                      : undefined
                  }
                  className={r}
                  onClick={() => rate(i)}
                >
                  <div className="row spread">
                    <strong>{r}</strong>
                    {user.showKeyboardHints && <kbd>{i + 1}</kbd>}
                  </div>
                  <div className="row spread">
                    {preview?.label}
                    <span className="dots">
                      {Array.from({ length: 15 }, (_, j) => (
                        <i key={j} className={j === preview?.dotPosition ? 'here' : ''} />
                      ))}
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        </>
      )}
      {paused && (
        <Modal title="Session paused" onClose={() => pause(false)}>
          <p>
            {s.deckName} · {sessionProgress(s)}
          </p>
          <Steps value={idx} total={s.totalCards} />
          <Problem error={a.error || sync.error} />
          <Btn onClick={() => pause(false)}>Resume study</Btn>
          <Btn tone="plain" onClick={() => change('pause')} disabled={a.busy}>
            Finish later
          </Btn>
        </Modal>
      )}
    </>
  )
}
