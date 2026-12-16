import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { api } from '../../api/client'
import { Btn, Label, Problem, useAction } from '../../design-system'
import {
  availableShapes,
  maxTiles,
  offlineShapes,
  shapeRequest,
  tileSeparators,
  type TileFormat,
  type analyzeTiles,
} from './kanji'

export function TileFormatSettings({
  format,
  change,
}: {
  format: TileFormat
  change: (value: TileFormat) => void
}) {
  return (
    <div className="anki-tiles-format">
      <Label label="Tile field contents">
        <select
          aria-label="Tile field contents"
          value={format.contents}
          onChange={(e) => change({ ...format, contents: e.target.value as TileFormat['contents'] })}
        >
          <option value="tray">Full tile pool (answer + distractors)</option>
          <option value="distractors">Distractors only</option>
        </select>
      </Label>
      <Label label="Tile field format">
        <select
          aria-label="Tile field format"
          value={format.separator}
          onChange={(e) => change({ ...format, separator: e.target.value as TileFormat['separator'] })}
        >
          {Object.entries(tileSeparators).map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      </Label>
      <small>
        Match your existing Anki template. Modern Kanji Model uses the full pool as a JSON array.
      </small>
    </div>
  )
}

type Tiles = ReturnType<typeof analyzeTiles>
type ShapeResponse = { suggestions?: { kanji?: unknown; similarityType?: unknown }[] }

export function KanjiTiles({
  name,
  draft,
  change,
  format,
  word,
  tiles,
  packed,
  disabled,
}: {
  name: string
  draft: string
  change: (value: string) => void
  format: TileFormat
  word: string
  tiles: Tiles
  packed: string
  disabled: boolean
}) {
  const [result, setResult] = useState<{ word: string; shapes: unknown[] }>()
  const action = useAction()
  const query = shapeRequest(word, tiles)
  const aiShapes = result?.word === word ? availableShapes(tiles, result.shapes) : []
  const localShapes = availableShapes(
    tiles,
    offlineShapes(tiles.answer).filter((x) => !aiShapes.includes(x)),
  )
  const atLimit = tiles.answer.length + tiles.extras.length >= maxTiles
  const demo = import.meta.env.VITE_DEMO_MODE === '1'
  const chips = (chars: string[]) =>
    chars.map((c) => (
      <button
        key={c}
        type="button"
        className="anki-tile anki-tile-choice"
        aria-label={'Add distractor ' + c}
        disabled={disabled || atLimit}
        onClick={() => change(draft.trim() ? draft.trimEnd() + ' ' + c : c)}
        lang="ja"
      >
        {c}
      </button>
    ))
  return (
    <div className="anki-tile-editor stack">
      <Label label="Distractors">
        <textarea
          aria-label={name}
          rows={2}
          maxLength={1024}
          value={draft}
          disabled={disabled}
          lang="ja"
          placeholder="e.g. 揚 湯 陽"
          onChange={(e) => change(e.target.value)}
        />
      </Label>
      <small>Type or paste replacement tiles. Separate them with spaces or commas.</small>
      <div className="row wrap anki-tile-preview" aria-label="Answer tiles">
        {tiles.answer.map((c, i) => (
          <b className="anki-tile" key={i} lang="ja">
            {c}
          </b>
        ))}
        {tiles.extras.map((c) => (
          <button
            aria-label={'Remove distractor ' + c}
            title={'Remove distractor ' + c}
            type="button"
            className="anki-tile anki-tile-choice"
            key={c}
            lang="ja"
            disabled={disabled || (!!tiles.issue && !atLimit)}
            onClick={() => change(tiles.extras.filter((x) => x !== c).join(' '))}
          >
            {c} <span aria-hidden="true">×</span>
          </button>
        ))}
      </div>
      {tiles.ignored.length > 0 && (
        <small role="status">
          Excluded duplicate or answer tiles: {[...new Set(tiles.ignored)].join(' ')}
        </small>
      )}
      {tiles.issue && word && <Problem error={tiles.issue} />}
      {!demo && (
        <div className="row wrap">
          <Btn
            type="button"
            tone="plain"
            icon={Sparkles}
            pending={action.busy}
            disabled={disabled || !query}
            onClick={() => {
              if (!query) return
              void action.run(async () => {
                setResult(undefined)
                const r = await api<ShapeResponse>(
                  '/ai/kanji-distractors',
                  'POST',
                  query,
                  AbortSignal.timeout(15000),
                )
                const shapes = Array.isArray(r.suggestions)
                  ? r.suggestions.filter((s) => s?.similarityType === 'shape').map((s) => s.kanji)
                  : []
                setResult({ word, shapes })
              })
            }}
          >
            Suggest similar kanji
          </Btn>
          <small>AI sends target kanji only. Your reading, notes and attachments stay local.</small>
        </div>
      )}
      {!demo && !query && !tiles.issue && !atLimit && (
        <small>
          AI shape suggestions require 1–8 distinct kanji. Kana-only words can use manual tiles.
        </small>
      )}
      <Problem error={action.error} />
      {!!aiShapes.length && (
        <div className="stack">
          <small>AI shape suggestions · click to add</small>
          <div className="row wrap">{chips(aiShapes)}</div>
        </div>
      )}
      {result?.word === word && !aiShapes.length && (
        <small role="status">No new shape suggestions. You can still edit tiles manually.</small>
      )}
      {!!localShapes.length && (
        <div className="stack">
          <small>Offline shape suggestions · click to add</small>
          <div className="row wrap">{chips(localShapes)}</div>
        </div>
      )}
      {!!packed && (
        <small>
          {tiles.answer.length} answer + {tiles.extras.length} distractor tiles.{' '}
          {format.contents === 'tray'
            ? 'Preview lists the answer first; Anki shuffles if your template does so.'
            : 'Your template must add the answer itself.'}
        </small>
      )}
    </div>
  )
}
