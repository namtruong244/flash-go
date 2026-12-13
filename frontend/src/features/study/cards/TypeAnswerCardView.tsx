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
    <div className="face stack">
      <span className="eyebrow">Listen and type</span>
      <h2>{String(card.fields[field === 'front' ? 'back' : 'front'] ?? '')}</h2>
      {answer ? (
        <Diff typed={typed} expected={expected} />
      ) : (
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
      )}
      {answer && Boolean(card.fields.hint) && <p>{String(card.fields.hint)}</p>}
    </div>
  )
}
