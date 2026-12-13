import { useState, useEffect } from 'react'
import type { Card } from '../../../api/models'
import { shuffle } from './ClozeCardView'
export function KanjiBuilderCardView({ card, answer }: { card: Card; answer: boolean }) {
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
  return (
    <div className="face stack">
      <span className="eyebrow">
        {!answer ? 'Build the word' : word === config.targetWord ? 'Kanji answer' : 'Kanji correction'}
      </span>
      <h2>{String(card.fields.back || '')}</h2>
      <p>{String(card.fields.reading || '')}</p>
      <div className="row wrap tray slots">
        {target.map((c, i) => (
          <button
            key={i}
            disabled={answer}
            onClick={() => set(selected.filter((_, j) => j !== i))}
            className={answer ? (tray[selected[i]] === c ? 'correct' : 'wrong') : ''}
          >
            {tray[selected[i]] || ' '}
          </button>
        ))}
      </div>
      {answer ? (
        <div className="stack">
          <h2>{config.targetWord}</h2>
          {target.map(
            (g, i) =>
              g !== tray[selected[i]] && (
                <p key={i}>
                  {tray[selected[i]] || '–'} {gloss(tray[selected[i]])} → {g} {gloss(g)}
                </p>
              ),
          )}
        </div>
      ) : (
        <>
          <div className="row wrap tray">
            {tray.map((v, i) => (
              <button key={i} disabled={selected.includes(i)} onClick={() => add(i)}>
                {v}
                <small>{i < 8 ? i + 1 : ''}</small>
              </button>
            ))}
          </div>
          <div className="row">
            <button onClick={() => set(selected.slice(0, -1))} disabled={!selected.length}>
              Undo tile
            </button>
            <button onClick={() => set([])}>Reset</button>
          </div>
        </>
      )}
    </div>
  )
}
