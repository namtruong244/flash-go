import { useEffect, useLayoutEffect, useState } from 'react'
import type { Card, Gap } from '../../../api/models'
import { createPortal } from 'react-dom'
import { Circle, CircleCheck, Lightbulb } from 'lucide-react'
import { ClozePlain } from './ClozePlain'
import './choices.css'
export function shuffle<T>(values: T[]): T[] {
  const a = [...values]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}
export function ClozeCardView({
  card,
  answer,
  check,
}: {
  card: Card
  answer: boolean
  check: () => void
}) {
  const payload = card.clozePayload,
    passage = String(payload?.passage || card.fields.front || '')
  const gap = payload?.gaps?.find((g) => g.gapIndex === payload.gapIndex) || (payload as Gap)
  const [hint, show] = useState(false),
    [picked, pick] = useState(''),
    [opts] = useState(() => {
      const values = [{ text: gap.answer, rationale: 'Correct.' }, ...(gap.choices || []).slice(0, 3)]
      return gap.shuffleChoices ? shuffle(values) : values
    })
  const idx =
    gap.start != null && passage.slice(gap.start, gap.end) === gap.answer
      ? gap.start
      : passage.indexOf(gap.answer)
  useEffect(() => {
    if (answer || opts.length <= 1) return
    const handler = (e: KeyboardEvent) => {
      if (
        !e.repeat &&
        !document.querySelector('dialog[open]') &&
        /^[1-4]$/.test(e.key) &&
        opts[+e.key - 1]
      ) {
        e.preventDefault()
        pick(opts[+e.key - 1].text)
        check()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [answer, opts, check])
  const [host, setHost] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    setHost(document.getElementById('review-choices'))
  }, [])
  if (opts.length === 1)
    return <ClozePlain card={card} gap={gap} answer={answer} passage={passage} idx={idx} />
  const correct = picked === gap.answer
  const choices = (
    <div
      className="cloze-choices"
      data-long-options={opts.some((choice) => Array.from(choice.text).length > 48) || undefined}
      role="group"
      aria-label="Choose one answer"
    >
      {opts.map((c, i) => (
        <button
          type="button"
          className="paper"
          key={i}
          onClick={() => {
            pick(c.text)
            check()
          }}
        >
          <kbd>{i + 1}</kbd>
          <span>{c.text}</span>
          <Circle aria-hidden="true" size={20} />
          <CircleCheck aria-hidden="true" size={20} />
        </button>
      ))}
    </div>
  )
  return (
    <div className="cloze-has-choices">
      <div className={'eyebrow ' + (answer && picked && !correct ? 'danger-text' : '')}>
        {answer ? (picked ? 'You chose “' + picked + '”' : 'Correct answer') : 'Choose the missing word'}
      </div>
      <h2>
        {idx >= 0 ? passage.slice(0, idx) : passage}
        <mark className={answer ? 'correct' : ''}>{answer ? gap.answer : ' _____ '}</mark>
        {idx >= 0 ? passage.slice(idx + gap.answer.length) : ''}
      </h2>
      {answer ? (
        <>
          <hr />
          {!!card.fields.back && <div className="pronunciation">{String(card.fields.back)}</div>}
          {picked && (
            <div role="status">
              <strong className={correct ? 'correct' : 'wrong'}>
                {correct ? 'Correct choice' : 'Not quite · ' + picked}
              </strong>
              <p>{opts.find((o) => o.text === picked)?.rationale}</p>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="row wrap">
            <span className="muted">Choose one answer below.</span>
            {gap.hint && (
              <button type="button" onClick={() => show(!hint)}>
                <Lightbulb size={17} /> {hint ? gap.hint : 'Show hint'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                pick('')
                check()
              }}
            >
              Show answer
            </button>
          </div>
          {host ? createPortal(choices, host) : choices}
        </>
      )}
    </div>
  )
}
