import { createContext, useContext, type ReactNode } from 'react'
import { Volume2 } from 'lucide-react'
import type { Card } from '../../../api/models'
import { mediaUrl } from '../../../api/client'

export const ReviewAudio = createContext<(() => void) | undefined>(undefined)

export function Listen({ label, compact = false }: { label?: string; compact?: boolean }) {
  const play = useContext(ReviewAudio)
  if (!play) return null
  return (
    <button
      aria-label={label || 'Replay audio'}
      aria-keyshortcuts="r"
      className={'review-listen' + (compact ? ' round' : '')}
      onClick={play}
    >
      {label} <Volume2 size={20} />
    </button>
  )
}

export function pronunciation(card: Card) {
  const ipa = card.media?.find((m) => m.kind === 'audio')?.audioMeta?.ipa
  return typeof ipa === 'string' ? ipa : ''
}

// Optional named fields come from the learner's note template. Only read
// fields explicitly assigned to this side; a hidden field is not a prompt.
export function detail(card: Card, name: string, side: 'front' | 'back' = 'back') {
  const field = card.fieldDefinitions?.find((f) => f.type === 'text' && f.name.toLowerCase() === name)
  if (!field || !card.template?.[`${side}Blocks`]?.some((b) => b.fieldId === field.fieldId)) return ''
  return String(card.fields[field.fieldId] ?? '')
}

export function ReviewFace({
  card,
  children,
  artwork,
  variant = '',
}: {
  card: Card
  children: ReactNode
  artwork?: ReactNode
  variant?: string
}) {
  const asset = card.media?.find((m) => m.kind === 'image')
  const image = mediaUrl(asset?.publicUrl)
  return (
    <div className={'face ' + (artwork || image ? 'split ' : '') + variant}>
      <div className="review-copy">{children}</div>
      {artwork ||
        (image && (
          <img
            className={asset?.source === 'upload' ? 'prompt study-image-fit' : 'prompt'}
            src={image}
            alt="Visual prompt"
          />
        ))}
    </div>
  )
}
