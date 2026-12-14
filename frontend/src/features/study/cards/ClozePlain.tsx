import { useState } from 'react'
import { Lightbulb } from 'lucide-react'
import type { Card, Gap } from '../../../api/models'
import { Listen, pronunciation, detail } from './ReviewFace'

export function ClozePlain({
  card,
  gap,
  answer,
  passage,
  idx,
}: {
  card: Card
  gap: Gap
  answer: boolean
  passage: string
  idx: number
}) {
  const [hint, setHint] = useState(false)
  const note = detail(card, 'usage')
  return (
    <div className="cloze-plain">
      <span className="eyebrow">Complete the sentence</span>
      <h2>
        {idx >= 0 ? passage.slice(0, idx) : passage}
        <mark>{answer ? gap.answer : ' _____ '}</mark>
        {idx >= 0 ? passage.slice(idx + gap.answer.length) : ''}
      </h2>
      {gap.hint && !answer && (
        <button className="review-listen" aria-pressed={hint} onClick={() => setHint(!hint)}>
          {hint ? gap.hint : 'Show hint'} <Lightbulb size={18} />
        </button>
      )}
      {answer && (
        <>
          <hr />
          <div className="pronunciation">
            <Listen compact />
            {note || pronunciation(card)}
          </div>
          {Boolean(card.fields.back) && <p className="definition">{String(card.fields.back)}</p>}
        </>
      )}
    </div>
  )
}
