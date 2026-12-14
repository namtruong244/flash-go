import { useState } from 'react'
import { Lightbulb, Plus, ImagePlus } from 'lucide-react'
import { AudioPreview } from '../../design-system/AudioPreview'
import { Toggle } from '../../design-system'
import type { Gap, Pin, Kanji, Template, Values, NoteType } from '../../api/models'
import { Pins } from '../study/cards/ImageOcclusionCardView'
import { Diff } from '../study/cards/TypeAnswerCardView'

export type Draft = {
  gaps: Gap[]
  activeGap: number
  selectGap: (i: number) => void
  pins: Pin[]
  activeLabel: number
  selectLabel: (i: number) => void
  updatePins: (next: Pin[]) => void
  hide: boolean
  toggle: (v: boolean) => void
  kanji: Kanji
}

export function DraftSide({
  type,
  values,
  media,
  draft,
  template,
  edit,
  back,
  typed,
  setTyped,
}: {
  type: NoteType
  values: Values
  media?: Record<string, string>
  draft: Draft
  template: Template
  edit: (t: Template) => void
  back: boolean
  typed: string
  setTyped: (value: string) => void
}) {
  const [showHint, setHint] = useState(false)
  const front = String(values.front || ''),
    meaning = String(values.back || '')
  const audio = media?.[String(values.audio)],
    image = media?.[String(values.image)]
  const example = String(values.example || '')
  const photo = (
    <>
      <span className="eyebrow">Image</span>
      {image ? (
        <img className="draft-photo" alt="Card preview" src={image} />
      ) : (
        <div className="photo-slot">
          <ImagePlus />
          Choose an image
        </div>
      )}
    </>
  )
  const details = (
    <>
      {meaning && (
        <>
          <span className="eyebrow">Definition</span>
          <p>{meaning}</p>
        </>
      )}
      {example && (
        <>
          <span className="eyebrow">Example</span>
          <em>{example}</em>
        </>
      )}
    </>
  )
  if (type.kind === 'image_occlusion') {
    const target = draft.pins[draft.activeLabel]
    if (back)
      return (
        <>
          <span className="eyebrow">
            Label {target?.labelIndex} {audio && ' + audio'}
          </span>
          <h2>{target?.text || 'Label'}</h2>
          {audio && <AudioPreview compact src={audio} />}
          <hr />
          {details}
        </>
      )
    const next = Array.from({ length: 20 }, (_, i) => i + 1).find(
      (i) => !draft.pins.some((p) => p.labelIndex === i),
    )
    return (
      <>
        <strong>{front || 'Name the highlighted part.'}</strong>
        {image ? <Pins src={image} pins={draft.pins} onChange={draft.updatePins} /> : photo}
        <div className="row wrap">
          <button
            disabled={!image || !next}
            type="button"
            onClick={() => {
              if (next)
                draft.updatePins([
                  ...draft.pins,
                  { labelIndex: next, text: '', anchorX: 0.5, anchorY: 0.5, badgeX: 0.3, badgeY: 0.3 },
                ])
            }}
          >
            <Plus size={17} /> Add mask
          </button>
          <Toggle label="Hide other labels" value={draft.hide} onChange={draft.toggle} />
        </div>
        <small>Click the photo to add a label. Drag a dot or label to move it.</small>
      </>
    )
  }
  if (type.kind === 'cloze') {
    const gap = draft.gaps[draft.activeGap]
    const offset = !gap
      ? -1
      : gap.start != null && front.slice(gap.start, gap.end) === gap.answer
        ? gap.start
        : front.indexOf(gap.answer)
    return (
      <>
        {!back && photo}
        <span className="eyebrow">
          {back ? 'Completed passage' : gap ? 'Passage · gap ' + gap.gapIndex : 'Passage'}
        </span>
        <h2 className="draft-passage">
          {offset < 0 ? (
            front || 'Select words in your passage to add gaps.'
          ) : (
            <>
              {front.slice(0, offset)}
              <mark>{back ? gap.answer : ' ____ '}</mark>
              {front.slice(offset + gap.answer.length)}
            </>
          )}
        </h2>
        {gap?.hint && !back && (
          <button onClick={() => setHint(!showHint)}>
            <Lightbulb size={17} /> {showHint ? gap.hint : 'Show hint'}
          </button>
        )}
        {back && details}
      </>
    )
  }
  if (type.kind === 'kanji_builder') {
    const answer = Array.from(front)
    const tray = [...answer, ...draft.kanji.distractors.map((d) => d.kanji)]
    return (
      <>
        {!back && (
          <>
            {photo}
            <div className="row wrap spread">
              <strong>{meaning}</strong>
              <span>{String(values.reading || '')}</span>
            </div>
          </>
        )}
        <span className="eyebrow">{back ? 'Answer · word' : 'Word + distractors'}</span>
        <div className={'kanji-sample row wrap' + (back ? ' solution' : '')}>
          {(back ? answer : tray).map((k, i) => (
            <b key={i}>{k}</b>
          ))}
        </div>
        {back && (
          <>
            <strong>{String(values.reading || '')}</strong>
            {example && <p>{example}</p>}
          </>
        )}
        {audio && <AudioPreview src={audio} compact />}
      </>
    )
  }
  const field = template.typeAnswerFieldId || 'back'
  const expected = String(values[field] || '')
  return back ? (
    <>
      <label className="field">
        <span className="eyebrow">Check against</span>
        <select
          aria-label="Type answer field"
          value={field}
          onChange={(e) => edit({ ...template, typeAnswerFieldId: e.target.value })}
        >
          {type.fields
            .filter((f) => f.type === 'text' || f.type === 'rich_text')
            .map((f) => (
              <option key={f.fieldId} value={f.fieldId}>
                {f.name}
              </option>
            ))}
        </select>
      </label>
      {typed ? <Diff expected={expected} typed={typed} /> : <h2>{expected || 'Answer'}</h2>}
      {!!values.hint && <small>{String(values.hint)}</small>}
      <hr />
      <span className="eyebrow">Meaning</span>
      <p>{field === 'front' ? meaning : front}</p>
      {example && <em>{example}</em>}
    </>
  ) : (
    <>
      {photo}
      {audio && <AudioPreview src={audio} compact />}
      <label className="field">
        <span>{audio ? 'Spell what you hear.' : 'Try an answer to test the card.'}</span>
        <input
          aria-label="Test typing"
          autoComplete="off"
          maxLength={4000}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      </label>
    </>
  )
}
