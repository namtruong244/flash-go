import { useRef, useState } from 'react'
import { X, Sparkles } from 'lucide-react'
import type { Gap, Kanji, Pin } from '../../../api/models'
import { Btn, Label, Problem, Toggle, useAction } from '../../../design-system'
import { KanjiSuggestions, ClozeSuggestions } from '../../ai-assist/DistractorPanels'
export function ClozeEditor({
  passage,
  current,
  set,
  change,
  gaps,
  save,
}: {
  passage: string
  current: number
  set: (index: number) => void
  change: (text: string) => void
  gaps: Gap[]
  save: (values: Gap[]) => void
}) {
  const area = useRef<HTMLTextAreaElement>(null),
    a = useAction(),
    [choices, show] = useState(false)
  const gap = gaps[current]
  function patch(data: Partial<Gap>) {
    save(gaps.map((g, i) => (i === current ? { ...g, ...data } : g)))
  }
  function add() {
    const { selectionStart: start, selectionEnd: end } = area.current!
    const answer = passage.slice(start, end)
    if (!answer.trim() || Array.from(answer).length > 200) {
      a.setError('Select a word or phrase of up to 200 characters in the passage.')
      return
    }
    const gapIndex = Array.from({ length: 20 }, (_, i) => i + 1).find(
      (x) => !gaps.some((g) => g.gapIndex === x),
    )
    if (
      !gapIndex ||
      gaps.some((g) => g.start != null && g.end != null && start < g.end && end > g.start)
    ) {
      a.setError('Choose a separate gap, up to 20 per note.')
      return
    }
    a.setError('')
    save([...gaps, { gapIndex, answer, start, end, hint: '', shuffleChoices: true, choices: [] }])
    set(gaps.length)
  }
  return (
    <div className="stack cloze-fields">
      <Label label="Text">
        <textarea
          ref={area}
          value={passage}
          maxLength={4000}
          placeholder="Write a passage, then select words to turn into gaps."
          onChange={(e) => change(e.target.value)}
        />
      </Label>
      <div className="row wrap">
        <Btn className="compact" tone="plain" onClick={add}>
          Add gap
        </Btn>
        {gaps.map((g, i) => (
          <button
            type="button"
            key={g.gapIndex}
            onClick={() => set(i)}
            className={'btn compact ' + (current === i ? 'ink' : 'plain')}
          >
            {g.gapIndex} · {g.answer}
          </button>
        ))}
      </div>
      {gap && (
        <div className="stack dropzone">
          <div className="row spread">
            <strong>
              Gap {gap.gapIndex} · {gap.answer}
            </strong>
            <button
              type="button"
              aria-label="Remove gap"
              onClick={() => {
                save(gaps.filter((g) => g !== gap))
                set(0)
              }}
            >
              <X />
            </button>
          </div>
          <Label label="Hint">
            <input maxLength={200} value={gap.hint} onChange={(e) => patch({ hint: e.target.value })} />
          </Label>
          <div className="row spread">
            <h2 className="compact-heading">Multiple choice</h2>
            <Btn className="compact" icon={Sparkles} onClick={() => show(true)}>
              AI choices
            </Btn>
          </div>
          {(gap.choices || []).map((c, i) => (
            <div className="row" key={i}>
              <Label label={'Choice ' + (i + 1)}>
                <input
                  maxLength={200}
                  value={c.text}
                  onChange={(e) =>
                    patch({
                      choices: gap.choices.map((x) => (x === c ? { ...x, text: e.target.value } : x)),
                    })
                  }
                />
              </Label>
              <Label label="Why it doesn’t fit">
                <input
                  maxLength={300}
                  value={c.rationale}
                  onChange={(e) =>
                    patch({
                      choices: gap.choices.map((x) =>
                        x === c ? { ...x, rationale: e.target.value } : x,
                      ),
                    })
                  }
                />
              </Label>
              <button
                type="button"
                aria-label="Remove choice"
                onClick={() => patch({ choices: gap.choices.filter((x) => x !== c) })}
              >
                <X size={15} />
              </button>
            </div>
          ))}
          {(gap.choices || []).length < 3 && (
            <button
              type="button"
              onClick={() => patch({ choices: [...(gap.choices || []), { text: '', rationale: '' }] })}
            >
              + Add distractor
            </button>
          )}
          <Toggle
            label="Shuffle choices"
            value={gap.shuffleChoices}
            onChange={(shuffleChoices) => patch({ shuffleChoices })}
          />
          <small>{gap.excludedAlternatives?.join(' · ')}</small>
        </div>
      )}
      <Problem error={a.error} />
      {choices && gap && (
        <ClozeSuggestions
          passage={passage}
          gaps={gaps}
          initial={current}
          save={save}
          close={() => show(false)}
        />
      )}
    </div>
  )
}
export function OcclusionEditor({
  pins,
  save,
  active,
  select,
}: {
  pins: Pin[]
  save: (pins: Pin[]) => void
  active: number
  select: (n: number) => void
}) {
  return (
    <div className="pin-labels">
      <strong>Labels</strong>
      {pins.length === 0 && <small>Choose an image, then click on it to place labels.</small>}
      <div className="row wrap">
        {pins.map((pin, i) => (
          <div className="row" key={pin.labelIndex} data-active={i === active}>
            <span>{String(pin.labelIndex).padStart(2, '0')}</span>
            <input
              aria-label={'Label ' + pin.labelIndex}
              maxLength={120}
              value={pin.text}
              onFocus={() => select(i)}
              onChange={(e) => save(pins.map((p, j) => (j === i ? { ...p, text: e.target.value } : p)))}
            />
            <button
              type="button"
              aria-label={'Remove label ' + pin.labelIndex}
              onClick={() => save(pins.filter((p) => p !== pin))}
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
export function KanjiEditor({
  config,
  save,
  reading,
  meaning,
}: {
  config: Kanji
  save: (v: Kanji) => void
  reading: string
  meaning: string
}) {
  const [open, set] = useState(false)
  return (
    <div className="stack kanji-fields">
      <div className="row spread">
        <strong>Distractors</strong>
        <Btn
          tone="plain"
          className="compact find-media"
          disabled={!config.targetWord}
          icon={Sparkles}
          onClick={() => set(true)}
        >
          AI suggest
        </Btn>
      </div>
      <Label label="Distractor kanji">
        <input
          placeholder="Add characters, e.g. 車 行 千"
          value={config.distractors.map((d) => d.kanji).join('')}
          onChange={(e) =>
            save({
              ...config,
              distractors: Array.from(e.target.value.replace(/[\s,]/g, ''))
                .slice(0, 11)
                .map(
                  (k) =>
                    config.distractors.find((d) => d.kanji === k) || {
                      kanji: k,
                      gloss: '',
                      targetIndex: 0,
                      pinned: false,
                      similarityType: 'manual',
                    },
                ),
            })
          }
        />
      </Label>
      <details>
        <summary>Kanji meanings</summary>
        <div className="two">
          {Array.from(config.targetWord).map((k, i) => (
            <Label label={k + ' · meaning'} key={i}>
              <input
                maxLength={80}
                value={config.targetGlosses.find((t) => t.kanji === k)?.gloss || ''}
                onChange={(e) =>
                  save({
                    ...config,
                    targetGlosses: [
                      ...config.targetGlosses.filter((t) => t.kanji !== k),
                      { kanji: k, gloss: e.target.value },
                    ],
                  })
                }
              />
            </Label>
          ))}
        </div>
      </details>
      <Toggle
        label="Shuffle tiles"
        value={config.shuffleTiles}
        onChange={(shuffleTiles) => save({ ...config, shuffleTiles })}
      />
      {open && (
        <KanjiSuggestions
          initial={config}
          reading={reading}
          meaning={meaning}
          save={save}
          close={() => set(false)}
        />
      )}
    </div>
  )
}
