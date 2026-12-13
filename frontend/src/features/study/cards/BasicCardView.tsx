import type { Card } from '../../../api/models'
import { mediaUrl } from '../../../api/client'
import { TemplatePreview } from '../../studio/TemplatePreview'
export function BasicCardView({ card, answer }: { card: Card; answer: boolean }) {
  const { template, fieldDefinitions, fields } = card
  const reverse = template?.templateId === 'reverse' || card.templateName === 'Reverse'
  const front = String(card.primaryText || fields.front || ''),
    back = String(card.secondaryText || fields.back || '')
  const image = mediaUrl(card.media?.find((m) => m.kind === 'image')?.publicUrl)
  const custom =
    template?.useCustomHtml ||
    card.noteTypeKind === 'custom' ||
    (template?.frontBlocks || []).some(
      (b) => b.fontSizePx || b.style || !['front', 'back', 'image'].includes(b.fieldId),
    ) ||
    (template?.backBlocks || []).some(
      (b) => b.fontSizePx || b.style || !['front', 'back', 'audio'].includes(b.fieldId),
    )
  if (custom)
    return (
      <TemplatePreview
        template={template}
        fields={fields}
        definitions={fieldDefinitions || []}
        back={answer}
        media={card.mediaById}
      />
    )
  return (
    <div className={'face ' + (image ? 'split' : '')}>
      <div className="stack">
        <span className="eyebrow">
          {answer
            ? 'Answer'
            : reverse
              ? 'Which word fits?'
              : card.noteTypeKind === 'photo_recall'
                ? 'Name this image'
                : 'What does this mean?'}
        </span>
        <h1>{reverse ? back : front}</h1>
        {answer ? (
          <h2 className="basic-answer">{reverse ? front : back}</h2>
        ) : (
          <p>Say the {reverse ? 'word' : 'meaning'} in your own words.</p>
        )}
        {answer && Boolean(fields.example) && <p>{String(fields.example)}</p>}
      </div>
      {image && <img className="prompt" src={image} alt="Visual prompt" />}
    </div>
  )
}
