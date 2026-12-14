import { createPortal } from 'react-dom'
import { ArrowRight, Check, RotateCcw, Undo2, X } from 'lucide-react'
import { detail, Listen, ReviewFace } from './ReviewFace'
import { useState, useEffect, useLayoutEffect } from 'react'
import type { Card } from '../../../api/models'
import { shuffle } from './ClozeCardView'
export function KanjiBuilderCardView({
  card,
  answer,
  check,
}: {
  card: Card
  answer: boolean
  check?: () => void
}) {
  const [host, setHost] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    setHost(document.getElementById('review-kanji'))
  }, [])
  const config = card.kanjiPayload!,
    target = Array.from(config.targetWord)
  const [tray] = useState(() => {
    const all = [...target, ...(config.distractors || []).map((d) => d.kanji)]
    return config.shuffleTiles ? shuffle(all) : all
  })
  const [selected, set] = useState<number[]>([])
  function add(i: number) {
    if (i < tray.length && !selected.includes(i) && selected.length < target.length)
      set([...selected, i])
  }
  useEffect(() => {
    if (answer) return
    function key(e: KeyboardEvent) {
      if (!e.repeat && !document.querySelector('dialog[open]') && /^[1-8]$/.test(e.key)) {
        e.preventDefault()
        const i = +e.key - 1
        if (i < tray.length) set((s) => (s.length >= target.length || s.includes(i) ? s : [...s, i]))
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [answer, tray, target.length])
  const glyphs = [...(config.targetGlosses || []), ...(config.distractors || [])]
  const gloss = (text: string) => glyphs.find((g) => g.kanji === text)?.gloss || ''
  const word = selected.map((i) => tray[i]).join('')
  const correct = word === config.targetWord
  const errors = target.flatMap((glyph, i) =>
    tray[selected[i]] === glyph ? [] : [{ glyph, i, picked: tray[selected[i]] }],
  )
  const example = detail(card, 'example')
  const translation = detail(card, 'translation')
  const controls = (
    <div className="kanji-controls controls">
      <div className="row wrap">
        <h2 className="compact-heading">Choose the next kanji</h2>
        <button
          onClick={() => set(selected.slice(0, -1))}
          disabled={!selected.length}
          aria-label="Undo tile"
        >
          <Undo2 size={18} /> Undo tile
        </button>
        <button onClick={() => set([])}>
          <RotateCcw size={17} /> Reset
        </button>
      </div>
      <div className="tray kanji-tray">
        {tray.map((v, i) => (
          <button key={i} disabled={selected.includes(i)} onClick={() => add(i)}>
            {v}
            <small>{i < 8 ? i + 1 : ''}</small>
            {selected.includes(i) && <Check size={17} />}
          </button>
        ))}
      </div>
      {check && (
        <button
          className="btn ink"
          onClick={check}
          aria-label="Check answer"
          aria-describedby="kanji-count"
        >
          Check answer <ArrowRight size={23} />
          <span id="kanji-count">
            {selected.length} of {target.length} selected
          </span>
        </button>
      )}
    </div>
  )
  return (
    <>
      <ReviewFace card={card} variant="kanji-face">
        <span className={'eyebrow' + (answer && !correct ? ' correction' : '')}>
          {!answer
            ? 'Build the word'
            : correct
              ? 'Correct answer'
              : target.length === 3 && errors.length === 1 && errors[0].i === 1
                ? 'Check the middle kanji'
                : 'Check the highlighted kanji'}
        </span>
        <h2>{String(card.fields.back || '')}</h2>
        <div className="pronunciation">
          <Listen compact />
          {String(card.fields.reading || '')}
        </div>
        <div className="row wrap tray slots" lang="ja">
          {target.map((c, i) => (
            <button
              key={i}
              disabled={answer || !tray[selected[i]]}
              aria-label={
                answer
                  ? c
                  : tray[selected[i]]
                    ? 'Remove ' + tray[selected[i]]
                    : 'Empty position ' + (i + 1)
              }
              onClick={() => set(selected.filter((_, j) => j !== i))}
              className={
                answer
                  ? tray[selected[i]] === c
                    ? 'correct'
                    : 'wrong'
                  : selected[i] != null
                    ? 'placed'
                    : ''
              }
            >
              {answer ? c : tray[selected[i]] || null}
              {!answer && selected[i] != null && <X size={16} />}
            </button>
          ))}
        </div>
        {answer ? (
          <div className="kanji-results" role="status">
            <span className="sr-only">{correct ? 'Kanji answer' : 'Kanji correction'}</span>
            {correct ? (
              <>
                <p lang="ja">{example || config.targetWord}</p>
                {translation && <small>{translation}</small>}
              </>
            ) : (
              errors.map(({ glyph, i, picked }) => (
                <div key={i}>
                  <p>
                    {picked ? 'You chose ' + picked + '.' : 'You left a gap.'} Use {glyph} in{' '}
                    {config.targetWord}.
                  </p>
                  <small>
                    {picked || '–'} {gloss(picked)} → {glyph} {gloss(glyph)}
                  </small>
                </div>
              ))
            )}
          </div>
        ) : (
          <>
            <p>Select kanji in order. Click a placed kanji to remove it.</p>
            {host ? createPortal(controls, host) : controls}
          </>
        )}
      </ReviewFace>
    </>
  )
}
