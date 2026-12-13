import { useEffect, useState } from 'react'
import type { Card, Gap } from '../../../api/models'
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
  return (
    <div className="face stack">
      <div className="eyebrow">
        Gap {gap.gapIndex} / {payload?.gaps?.length}
      </div>
      <h2>
        {idx >= 0 ? passage.slice(0, idx) : passage}
        <mark>{answer ? gap.answer : ' _____ '}</mark>
        {idx >= 0 ? passage.slice(idx + gap.answer.length) : ''}
      </h2>
      {gap.hint && !answer && (
        <button onClick={() => show(!hint)}>{hint ? gap.hint : 'Show hint'}</button>
      )}
      {opts.length > 1 && (
        <div className="two">
          {opts.map((c, i) => (
            <button
              key={i}
              className={
                'btn plain ' +
                (answer ? (c.text === gap.answer ? 'correct' : c.text === picked ? 'wrong' : '') : '')
              }
              disabled={answer}
              onClick={() => {
                pick(c.text)
                check()
              }}
            >
              <b>{i + 1}</b>
              {c.text}
            </button>
          ))}
        </div>
      )}
      {answer && picked && (
        <>
          <strong>{picked === gap.answer ? 'Correct choice' : 'Not quite · ' + picked}</strong>
          <p>{opts.find((o) => o.text === picked)?.rationale}</p>
        </>
      )}
    </div>
  )
}
