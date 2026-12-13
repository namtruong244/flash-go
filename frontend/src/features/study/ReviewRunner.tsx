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
  return <Run initial={q.data} />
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
    preloaded.current = preload(s.cards.flatMap((c) => c.mediaUrls || []))
  }, [s.cards])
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
  }, [idx, audio, s.autoPlayAudio])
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
    if (!answer || !card || a.busy || sync.error) return
    const lock = card.cardId + ':' + idx
    if (lastQueued.current === lock) return
    lastQueued.current = lock
    const durationMs = Math.max(0, Math.min(600000, Math.round(performance.now() - started.current)))
    try {
      box.push(
        {
          sessionId: s.sessionId,
          reviewEventId: crypto.randomUUID(),
          cardId: card.cardId,
          rating: ratings[i],
          durationMs,
        },
        (r) => {
          if (r.completed && r.sessionSummary) finish(r.sessionSummary as unknown as Summary)
          else if (r.requeueCard)
            set((v) => ({ ...v, cards: [...v.cards, r.requeueCard!], totalCards: v.totalCards + 1 }))
        },
      )
      set((v) => ({
        ...v,
        currentIndex: v.currentIndex + 1,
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
          <small>
            {idx} of {s.totalCards} reviewed
          </small>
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
          <Face key={card.cardId + ':' + idx} card={card} answer={answer} check={() => show(true)} />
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
            <small>FSRS · Next review</small>
          </div>
          <div className="ratings">
            {ratings.map((r, i) => {
              const preview = card.intervalPreviews?.[r]
              return (
                <button disabled={a.busy || !!sync.error} key={r} className={r} onClick={() => rate(i)}>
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
            {s.deckName} · {idx} of {s.totalCards} reviewed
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
