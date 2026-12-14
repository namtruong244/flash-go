import { CornerDownLeft } from 'lucide-react'
import { Listen, ReviewFace } from './ReviewFace'
import { useState } from 'react'
import type { Card } from '../../../api/models'
import { spellingDiff } from '../../../lib/spellingDiff'
export function Diff({ typed, expected }: { typed: string; expected: string }) {
  const diff = spellingDiff(typed, expected)
  return (
    <div className="diff">
      <small className="eyebrow">You typed</small>
      <div>
        {diff.map((d, i) => (
          <span key={i} className={d.kind}>
            {d.actual || '_'}
          </span>
        ))}
      </div>
      <small className="eyebrow">Correct spelling</small>
      <div>
        {diff.map((d, i) => (
          <span key={i} className={d.kind}>
            {d.expected || '·'}
          </span>
        ))}
      </div>
    </div>
  )
}
export function TypeAnswerCardView({
  card,
  answer,
  check,
}: {
  card: Card
  answer: boolean
  check: () => void
}) {
  const [typed, set] = useState('')
  const field = card.template?.typeAnswerFieldId || 'back',
    expected = String(card.fields[field] ?? '')
  return (
    <ReviewFace card={card} variant="typed-face">
      <span className="eyebrow">Spell what you hear</span>
      {!answer && <h2>{String(card.fields[field === 'front' ? 'back' : 'front'] ?? '')}</h2>}
      <Listen label="Replay word" compact={answer} />
      {answer ? (
        <Diff typed={typed} expected={expected} />
      ) : (
        <label className="typed-input">
          <span className="eyebrow">Your answer</span>
          <input
            autoFocus
            autoComplete="off"
            spellCheck={false}
            maxLength={4000}
            aria-label="Your answer"
            placeholder="Type your answer"
            value={typed}
            onChange={(e) => set(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) check()
            }}
          />
          <CornerDownLeft size={20} aria-hidden="true" />
        </label>
      )}
      {answer && Boolean(card.fields.hint) && <p className="definition">{String(card.fields.hint)}</p>}
      {answer && Boolean(card.fields.example) && (
        <p className="example">{String(card.fields.example)}</p>
      )}
    </ReviewFace>
  )
}
