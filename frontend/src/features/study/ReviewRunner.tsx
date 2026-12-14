import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, Link } from 'react-router-dom'
import {
  Bookmark,
  Keyboard,
  Layers,
  Pause,
  Undo2,
  LoaderCircle,
  Volume2,
  RotateCcw,
  BookOpen,
  FileText,
  House,
  Play,
} from 'lucide-react'
import { api, mediaUrl, preload, queryClient, useApi } from '../../api/client'
import type { Card, Session } from '../../api/models'
import { Btn, Loading, Modal, Problem, Steps, useAction } from '../../design-system'
import { useUser } from '../../app/AuthProvider'
import { outbox, useOutbox } from '../../lib/reviewQueue'
import { useReviewShortcuts } from '../../lib/useReviewShortcuts'
import { SessionComplete, type Summary } from './SessionComplete'
import { advance, reconcile } from './learningQueue'
import { elapsed, sessionProgress } from './StudyDashboard'
import { ReviewAudio, ReviewFace } from './cards/ReviewFace'
import './Review.css'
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
  if (!q.data && sync.count) return <p role="status">Waiting for saved ratings to sync…</p>
  if (!q.data) return <Loading />
  return <Run key={q.data.sessionId} initial={q.data} />
}
function Face({ card, answer, check }: { card: Card; answer: boolean; check: () => void }) {
  if (card.clozePayload)
    return (
      <ReviewFace card={card} variant="cloze-review">
        <ClozeCardView card={card} answer={answer} check={check} />
      </ReviewFace>
    )
  if (card.occlusionPayload) return <ImageOcclusionCardView card={card} answer={answer} />
  if (card.kanjiPayload) return <KanjiBuilderCardView card={card} answer={answer} check={check} />
  if (card.noteTypeKind === 'type_answer' || card.template?.typeAnswerFieldId)
    return <TypeAnswerCardView card={card} answer={answer} check={check} />
  return <BasicCardView card={card} answer={answer} />
}
function cardLabel(card: Card, index: number, total: number) {
  switch (card.noteTypeKind) {
    case 'basic_reversed':
      return 'Basic (and reversed card)'
    case 'basic_optional_reversed':
      return 'Basic (optional reversed card)'
    case 'type_answer':
      return 'Basic (type in the answer)'
    case 'photo_recall':
      return 'Card ' + String(index + 1).padStart(2, '0') + '  /  ' + total
    case 'cloze':
      return 'Cloze'
    default:
      return card.noteTypeName || 'Field notes'
  }
}
function direction(card: Card) {
  if (card.kanjiPayload)
    return 'Build the word · ' + Array.from(card.kanjiPayload.targetWord).length + ' kanji'
  const reverse = card.template?.templateId === 'reverse'
  const heading = card.occlusionPayload
    ? 'Identify the part'
    : card.clozePayload
      ? 'Complete the sentence'
      : card.noteTypeKind === 'type_answer'
        ? 'Listen → Type'
        : card.noteTypeKind === 'photo_recall'
          ? 'Photo → Word'
          : card.noteTypeKind.startsWith('basic')
            ? reverse
              ? 'Meaning → Word'
              : 'Word → Meaning'
            : card.templateName
  return (
    heading +
    '  ·  ' +
    (card.siblingCount > 1 ? 'Card ' + card.ordinal + ' of ' + card.siblingCount : '1 card')
  )
}
function Run({ initial }: { initial: Bundle }) {
  const [s, set] = useState(initial),
    [answerKey, reveal] = useState<string>(),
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
  // A late server correction can prioritize a newly due face. Never transfer
  // the previous face's revealed-answer state to the new prompt.
  const prompt = card?.cardId + ':' + s.reviewedCount
  const answer = answerKey === prompt
  const show = (visible: boolean) => reveal(visible ? prompt : undefined)
  const clock = useRef({ at: Date.parse(initial.serverTime), local: performance.now() })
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
    show(!answer)
  }
  function bookmark() {
    void a.run(async () => {
      const next = !card.bookmarked
      await api('/cards/' + card.cardId + '/bookmark', 'PUT', { bookmarked: next })
      set((v) => ({
        ...v,
        cards: v.cards.map((c) => (c.cardId === card.cardId ? { ...c, bookmarked: next } : c)),
      }))
    }, 'bookmark')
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
      clock.current = { at: Date.parse(updated.serverTime), local: performance.now() }
      set(updated)
      lastQueued.current = null
      show(false)
    }, job)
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
          clock.current = { at: Date.parse(r.serverTime), local: performance.now() }
          if (r.completed && r.sessionSummary) finish(r.sessionSummary as unknown as Summary)
          else if (requeue && !r.requeueCard) {
            a.setError('This retry changed elsewhere. Reload to refresh the queue.')
          } else set((v) => reconcile(v, eventId, r))
        },
      )
      const now = clock.current.at + (performance.now() - clock.current.local)
      set((v) => advance(v, rating, eventId, durationMs, now))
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
  const choices = Boolean(
    card.clozePayload?.gaps?.find((g) => g.gapIndex === card.clozePayload?.gapIndex)?.choices?.length,
  )
  const separateTray = Boolean(card.kanjiPayload || choices)
  const typeAnswer = card.noteTypeKind === 'type_answer' || card.template?.typeAnswerFieldId
  return (
    <>
      <div className="row spread session-info">
        <strong className="compact-heading">
          <Layers size={20} /> {s.deckName}
        </strong>
        <small>
          <FileText size={18} /> {direction(card)}
        </small>
        <div className="row">
          <small>{sessionProgress(s)}</small>
          <Steps value={idx} total={s.totalCards} />
        </div>
      </div>
      <Problem error={a.error} />
      <section className={answer ? 'review answered' : 'review asking'}>
        <div className="folder">
          <span className="eyebrow">
            <BookOpen size={17} />
            {cardLabel(card, idx, s.totalCards)}
          </span>
          <div className="paper pad">
            <div className="row card-tools">
              {separateTray && !answer && (
                <button aria-label="Pause" onClick={() => pause(true)}>
                  <Pause size={20} />
                </button>
              )}
              {audio && (
                <button
                  className="fallback-audio"
                  aria-label="Replay audio"
                  aria-keyshortcuts="r"
                  onClick={replay}
                >
                  <Volume2 />
                </button>
              )}
              {s.canUndo && (
                <button
                  aria-label="Undo last rating"
                  aria-busy={a.active === 'undo' || undefined}
                  disabled={!s.canUndo || a.busy}
                  onClick={() => change('undo')}
                >
                  {a.active === 'undo' ? (
                    <LoaderCircle className="action-spinner" aria-hidden="true" />
                  ) : (
                    <Undo2 />
                  )}
                </button>
              )}
              <button
                aria-label="Bookmark"
                aria-pressed={card.bookmarked}
                aria-busy={a.active === 'bookmark' || undefined}
                onClick={bookmark}
              >
                <Bookmark fill={card.bookmarked ? 'currentColor' : 'none'} />
              </button>
            </div>
            <ReviewAudio.Provider value={audio ? replay : undefined}>
              <Face key={prompt} card={card} answer={answer} check={() => show(true)} />
            </ReviewAudio.Provider>
            {answer && (
              <button onClick={toggle} className="back">
                <RotateCcw size={16} /> Back to question
              </button>
            )}
          </div>
        </div>
      </section>
      {separateTray && <div id={choices ? 'review-choices' : 'review-kanji'} hidden={answer} />}
      {!answer ? (
        separateTray ? null : (
          <div className="paper pad row spread controls">
            <Btn tone="plain" icon={Pause} onClick={() => pause(true)}>
              Pause
            </Btn>
            {user.showKeyboardHints && (
              <p>
                <Keyboard /> {typeAnswer ? 'Enter to check your spelling' : 'Space to reveal the answer'}
              </p>
            )}
            <Btn onClick={toggle}>{typeAnswer ? 'Check answer' : 'Show answer'}</Btn>
          </div>
        )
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
          <div className="pause-body">
            <p>
              {sessionProgress(s)} · {elapsed(s.studyTimeMs)}
            </p>
            <Steps value={idx} total={s.totalCards} />
            <Problem error={a.error || sync.error} />
            <p>
              {sync.count ? 'Some ratings are waiting to sync.' : 'Your ratings are saved.'} Resume from
              card {idx + 1} or return to Study and finish later.
            </p>
            <div className="row wrap spread">
              <Btn
                tone="plain"
                icon={House}
                onClick={() => change('pause')}
                disabled={a.busy}
                pending={a.active === 'pause'}
              >
                Finish later
              </Btn>
              <Btn icon={Play} onClick={() => pause(false)}>
                Resume review
              </Btn>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
