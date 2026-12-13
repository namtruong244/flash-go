import { useState } from 'react'
import { Pin, Sparkles } from 'lucide-react'
import { api } from '../../api/client'
import type { Kanji, Gap } from '../../api/models'
import { Btn, Label, Modal, Problem, Toggle, useAction, useToast } from '../../design-system'
export function KanjiSuggestions({
  initial,
  reading,
  meaning,
  close,
  save,
}: {
  initial: Kanji
  reading: string
  meaning: string
  close: () => void
  save: (k: Kanji) => void
}) {
  const [current, set] = useState(initial),
    [count, quantity] = useState(Math.max(1, 8 - Array.from(initial.targetWord).length)),
    [similarity, choose] = useState('mixed'),
    a = useAction(),
    toast = useToast()
  function generate() {
    void a.run(async () => {
      const data = await api<{ targets: Kanji['targetGlosses']; suggestions: Kanji['distractors'] }>(
        '/ai/kanji-distractors',
        'POST',
        {
          word: current.targetWord,
          reading,
          meaning,
          count,
          similarity,
          pinnedKanji: current.distractors.filter((d) => d.pinned).map((d) => d.kanji),
        },
      )
      set({ ...current, targetGlosses: data.targets, distractors: data.suggestions })
    })
  }
  return (
    <Modal title="AI distractors" onClose={close}>
      <h2>
        {current.targetWord} · {meaning}
      </h2>
      <div className="row">
        <Label label="Similarity">
          <select value={similarity} onChange={(e) => choose(e.target.value)}>
            {['mixed', 'shape', 'meaning', 'radical'].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </Label>
        <Label label="Distractors">
          <input
            type="number"
            min={1}
            max={8}
            value={count}
            onChange={(e) => quantity(Math.min(8, Math.max(1, +e.target.value)))}
          />
        </Label>
      </div>
      <Btn tone="plain" icon={Sparkles} onClick={generate} disabled={a.busy}>
        {current.distractors.length ? 'Regenerate' : 'Generate suggestions'}
      </Btn>
      {current.distractors.map((d, i) => (
        <div className="row line" key={i}>
          <h3>
            {current.targetGlosses?.[d.targetIndex]?.kanji ||
              Array.from(current.targetWord)[d.targetIndex]}{' '}
            → {d.kanji}
          </h3>
          <div className="grow">
            {d.gloss}
            <small>{d.similarityType}</small>
          </div>
          <button
            type="button"
            aria-pressed={d.pinned}
            aria-label={'Pin ' + d.kanji}
            onClick={() =>
              set({
                ...current,
                distractors: current.distractors.map((v) => (v === d ? { ...v, pinned: !v.pinned } : v)),
              })
            }
          >
            <Pin fill={d.pinned ? 'currentColor' : 'none'} />
          </button>
        </div>
      ))}
      <small>
        {Array.from(current.targetWord).length} correct + {current.distractors.length} distractors
      </small>
      <div className="row wrap tray">
        {[...Array.from(current.targetWord), ...current.distractors.map((d) => d.kanji)].map((c, i) => (
          <b key={i}>{c}</b>
        ))}
      </div>
      <Problem error={a.error} />
      <Btn
        disabled={!current.distractors.length || a.busy}
        onClick={() => {
          save(current)
          close()
          toast('Distractors applied.', () => save(initial))
        }}
      >
        Apply distractors
      </Btn>
    </Modal>
  )
}

export function ClozeSuggestions({
  passage,
  gaps,
  initial,
  save,
  close,
}: {
  passage: string
  gaps: Gap[]
  initial: number
  save: (v: Gap[]) => void
  close: () => void
}) {
  const [draft, edit] = useState(gaps),
    [index, select] = useState(initial),
    [generated, mark] = useState<number[]>([]),
    a = useAction(),
    toast = useToast()
  const gap = draft[index]
  function patch(p: Partial<Gap>) {
    edit((items) => items.map((g, i) => (i === index ? { ...g, ...p } : g)))
  }
  function generate() {
    void a.run(async () => {
      const r = await api<{ suggestions: Gap['choices']; excludedNote: string }>(
        '/ai/cloze-choices',
        'POST',
        { passage, gapIndex: gap.gapIndex, answer: gap.answer, hint: gap.hint, count: 3 },
      )
      if (!r.suggestions?.length)
        throw Error('No choices available. Try editing your hint or adding choices manually.')
      patch({
        choices: r.suggestions.slice(0, 3),
        excludedAlternatives: r.excludedNote ? [r.excludedNote] : [],
      })
      mark((v) => [...new Set([...v, index])])
    })
  }
  return (
    <Modal title="AI cloze choices" onClose={close}>
      <div className="row spread">
        <button type="button" disabled={a.busy || index === 0} onClick={() => select(index - 1)}>
          Previous gap
        </button>
        <span className="tag">
          Gap {index + 1} / {draft.length}
        </span>
        <button
          type="button"
          disabled={a.busy || index === draft.length - 1}
          onClick={() => select(index + 1)}
        >
          Next gap
        </button>
      </div>
      <p>{passage}</p>
      <h3>{gap.answer}</h3>
      <Btn tone="plain" disabled={a.busy} onClick={generate}>
        {generated.includes(index) ? 'Regenerate' : 'Generate choices'}
      </Btn>
      {gap.choices?.map((c, i) => (
        <section key={i}>
          <strong>{c.text}</strong>
          <small className="eyebrow">Why it doesn’t fit</small>
          <p>{c.rationale}</p>
        </section>
      ))}
      {!!gap.excludedAlternatives?.length && (
        <small>Excluded: {gap.excludedAlternatives.join(' · ')}</small>
      )}
      <Toggle
        label="Shuffle choices"
        value={gap.shuffleChoices}
        onChange={(shuffleChoices) => patch({ shuffleChoices })}
      />
      <Problem error={a.error} />
      <Btn
        disabled={a.busy || !generated.length}
        onClick={() => {
          save(draft)
          close()
          toast('AI choices applied.', () => save(gaps))
        }}
      >
        Apply choices
      </Btn>
    </Modal>
  )
}
