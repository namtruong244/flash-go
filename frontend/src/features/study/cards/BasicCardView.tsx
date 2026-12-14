import type { Card } from '../../../api/models'
import { TemplatePreview } from '../../studio/TemplatePreview'
import { Listen, ReviewFace, detail, pronunciation } from './ReviewFace'
import { ArrowLeftRight } from 'lucide-react'

function customLayout(card: Card) {
  const { template } = card
  const supports = (fieldId: string, names: string[]) =>
    card.fieldDefinitions?.some(
      (f) => f.fieldId === fieldId && f.type === 'text' && names.includes(f.name.toLowerCase()),
    )
  return (
    template?.useCustomHtml ||
    card.noteTypeKind === 'custom' ||
    template?.frontBlocks?.some(
      (b) =>
        b.fontSizePx ||
        b.style ||
        (!['front', 'back', 'image'].includes(b.fieldId) &&
          !supports(b.fieldId, ['prompt label', 'prompt hint'])),
    ) ||
    template?.backBlocks?.some(
      (b) =>
        b.fontSizePx ||
        b.style ||
        (!['front', 'back', 'audio'].includes(b.fieldId) &&
          !supports(b.fieldId, ['example', 'part of speech', 'definition'])),
    )
  )
}
export function BasicCardView({ card, answer }: { card: Card; answer: boolean }) {
  const { template, fieldDefinitions, fields } = card
  const reverse = template?.templateId === 'reverse' || card.templateName === 'Reverse'
  const photo = card.noteTypeKind === 'photo_recall'
  const optional = card.noteTypeKind === 'basic_optional_reversed' && !reverse && card.siblingCount > 1
  const front = String(card.primaryText || fields.front || ''),
    back = String(card.secondaryText || fields.back || '')
  if (customLayout(card))
    return (
      <TemplatePreview
        template={template}
        fields={fields}
        definitions={fieldDefinitions || []}
        back={answer}
        media={card.mediaById}
      />
    )
  const word = photo ? back : front
  const meaning = photo ? detail(card, 'definition') : back
  const prompt =
    detail(card, 'prompt label', 'front') ||
    (reverse ? 'Which word fits?' : photo ? 'Name this image' : 'What does this mean?')
  const hint =
    detail(card, 'prompt hint', 'front') ||
    (reverse
      ? 'Recall the word before revealing it.'
      : photo
        ? 'Recall the word for the picture.'
        : 'Say the meaning in your own words.')
  const question = reverse ? back : front
  const example = detail(card, 'example') || String(fields.example || '')
  const wordSize = Array.from(word).length > 8 ? 'long-word' : ''
  return (
    <ReviewFace
      card={card}
      variant={
        'basic-face ' + (reverse ? 'reverse' : optional ? 'optional' : photo ? 'photo' : 'forward')
      }
    >
      <span className="eyebrow">
        {answer && !reverse ? detail(card, 'part of speech') || 'Answer' : prompt}
      </span>
      {!answer ? (
        <>
          <h1 className={reverse || photo ? 'sentence' : 'word ' + wordSize}>
            {question || 'What do you see?'}
          </h1>
          {!reverse && !photo && <Listen label="Listen" />}
          <p className="prompt-hint">{hint}</p>
        </>
      ) : reverse ? (
        <>
          <h1 className="sentence">{question}</h1>
          <hr />
          <div className="row wrap reverse-word">
            <h2 className={'word ' + wordSize}>{word}</h2>
            <div className="pronunciation">
              <Listen compact />
              {pronunciation(card)}
            </div>
          </div>
        </>
      ) : (
        <>
          <h1 className={'word ' + wordSize}>{word}</h1>
          <div className="pronunciation">
            <Listen compact />
            {pronunciation(card)}
          </div>
          <hr />
          {meaning && <h2 className="definition">{meaning}</h2>}
        </>
      )}
      {answer && example && <p className="example">{example}</p>}
      {answer && optional && (
        <div className="reverse-info row">
          <ArrowLeftRight size={17} /> Reverse card <small>Meaning → Word</small>
        </div>
      )}
    </ReviewFace>
  )
}
