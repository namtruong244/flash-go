import { useState } from 'react'
import { Pin, Sparkles, Check, ShieldCheck } from 'lucide-react'
import { api } from '../../api/client'
import type { Kanji, Gap } from '../../api/models'
import './assist.css'
import { Btn, Modal, Problem, Toggle, useAction, useToast } from '../../design-system'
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
  const chars = Array.from(current.targetWord)
  return (
    <Modal title="Choose distractors" onClose={close}>
      <div className="stack assist kanji-assist">
        <p>Compare each suggestion with the correct kanji above it.</p>
        <div className="row wrap match-controls">
          <select aria-label="Similarity" value={similarity} onChange={(e) => choose(e.target.value)}>
            {['mixed', 'shape', 'meaning', 'radical'].map((k) => (
              <option key={k} value={k}>
                {k[0].toUpperCase() + k.slice(1)} similarity
              </option>
            ))}
          </select>
          <select aria-label="Distractors" value={count} onChange={(e) => quantity(+e.target.value)}>
            {Array.from({ length: 8 }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1} distractors
              </option>
            ))}
          </select>
          <Btn tone="plain" icon={Sparkles} onClick={generate} disabled={a.busy}>
            {current.distractors.length ? 'Regenerate' : 'Generate suggestions'}
          </Btn>
        </div>
        <div className="kanji-branches">
          {chars.map((target, i) => {
            const entry = current.targetGlosses.find((t) => t.kanji === target)
            return (
              <div key={i} className="kanji-branch">
                <div className="row source-glyph">
                  <strong>{target}</strong>
                  <span>
                    {entry?.reading}
                    <small>{entry?.gloss}</small>
                  </span>
                </div>
                <div className="candidate-list">
                  {current.distractors
                    .filter((d) => d.targetIndex === i || (!chars[d.targetIndex] && i === 0))
                    .map((d, j) => (
                      <button
                        className="paper"
                        type="button"
                        key={j}
                        aria-pressed={!!d.pinned}
                        aria-label={'Pin ' + d.kanji}
                        title={d.gloss}
                        onClick={() =>
                          set({
                            ...current,
                            distractors: current.distractors.map((v) =>
                              v === d ? { ...v, pinned: !v.pinned } : v,
                            ),
                          })
                        }
                      >
                        <Pin size={16} fill={d.pinned ? 'currentColor' : 'none'} />
                        <strong>{d.kanji}</strong>
                        {d.gloss}
                        <small>{d.similarityType}</small>
                      </button>
                    ))}
                </div>
              </div>
            )
          })}
        </div>
        <div className="row spread wrap">
          <small>
            <Pin size={17} /> Pinned choices stay when you regenerate.
          </small>
          <strong>
            {current.distractors.length} of {count} selected
          </strong>
        </div>
        <Problem error={a.error} />
        <div className="row wrap assist-actions">
          <div>
            <span className="eyebrow">Your tray</span>
            <div>
              {chars.length} correct + {current.distractors.length} distractors
            </div>
          </div>
          <div className="row wrap tray">
            {[...chars, ...current.distractors.map((d) => d.kanji)].map((c, i) => (
              <b key={i}>{c}</b>
            ))}
          </div>
          <Btn
            disabled={!current.distractors.length || a.busy}
            icon={Check}
            onClick={() => {
              save(current)
              close()
              toast('Distractors applied.', () => save(initial))
            }}
          >
            Apply distractors
          </Btn>
        </div>
      </div>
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
  const pos =
    gap.start != null && passage.slice(gap.start, gap.end) === gap.answer
      ? gap.start
      : passage.indexOf(gap.answer)
  return (
    <Modal title="Choose distractors" onClose={close}>
      <div className="stack assist cloze-assist">
        <div className="row wrap">
          <p className="grow">
            Gap {index + 1} of {draft.length} · {gap.hint}
          </p>
          <button type="button" disabled={a.busy || index === 0} onClick={() => select(index - 1)}>
            Previous gap
          </button>
          <Btn
            tone="plain"
            disabled={a.busy || index === draft.length - 1}
            onClick={() => select(index + 1)}
          >
            Next gap
          </Btn>
        </div>
        <div className="sentence-context">
          {pos < 0 ? (
            passage
          ) : (
            <>
              {passage.slice(0, pos)}
              <mark>{gap.answer}</mark>
              {passage.slice(pos + gap.answer.length)}
            </>
          )}
        </div>
        <div className="row wrap">
          <span className="eyebrow">Suggestions</span>
          <span className="eyebrow grow">Why it doesn’t fit</span>
          <Btn tone="plain" icon={Sparkles} disabled={a.busy} onClick={generate}>
            {generated.includes(index) ? 'Regenerate' : 'Generate choices'}
          </Btn>
        </div>
        <div className="cloze-results">
          {gap.choices?.map((c, i) => (
            <section key={i} className="choice row">
              <strong>{c.text}</strong>
              <p>{c.rationale}</p>
            </section>
          ))}
        </div>
        {!!gap.excludedAlternatives?.length && (
          <div className="row">
            <ShieldCheck size={21} />
            {gap.excludedAlternatives.join(' · ')}
          </div>
        )}
        <Problem error={a.error} />
        <div className="row spread wrap assist-actions">
          <Toggle
            label="Shuffle choices"
            value={gap.shuffleChoices}
            onChange={(shuffleChoices) => patch({ shuffleChoices })}
          />
          <Btn
            disabled={a.busy || !generated.length}
            icon={Check}
            onClick={() => {
              save(draft)
              close()
              toast('AI choices applied.', () => save(gaps))
            }}
          >
            Apply choices
          </Btn>
        </div>
      </div>
    </Modal>
  )
}
