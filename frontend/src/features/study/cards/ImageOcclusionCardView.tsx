import { Listen, ReviewFace, detail, pronunciation } from './ReviewFace'
import { useRef, type PointerEvent } from 'react'
import type { Card, Pin } from '../../../api/models'
import { mediaUrl } from '../../../api/client'
const clamp = (n: number) => Math.max(0, Math.min(1, n))
export function Pins({
  src,
  pins,
  review,
  onChange,
}: {
  src: string
  pins: Pin[]
  review?: { target?: number; answer: boolean; hideOthers: boolean }
  onChange?: (pins: Pin[]) => void
}) {
  const dragging = useRef<{ idx: number; point: 'anchor' | 'badge' } | null>(null)
  const badgeText = (pin: Pin) => {
    if (!review) return `${pin.labelIndex} ${pin.text}`
    const index = String(pin.labelIndex).padStart(2, '0')
    if (pin.labelIndex === review.target) return review.answer ? pin.text : `${index} ?`
    return `${index} ${review.hideOthers || review.target == null ? '?' : pin.text}`
  }
  const point = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) }
  }
  return (
    <div
      className={'pins ' + (onChange ? 'editable' : '')}
      onPointerDown={(e) => {
        if (!onChange || e.button !== 0) return
        const node = (e.target as Element).closest<HTMLElement>('[data-pin]')
        e.currentTarget.setPointerCapture(e.pointerId)
        if (node)
          dragging.current = {
            idx: Number(node.dataset.pin),
            point: node.classList.contains('anchor') ? 'anchor' : 'badge',
          }
        else if (pins.length < 20) {
          const { x, y } = point(e)
          const labelIndex = Array.from({ length: 20 }, (_, i) => i + 1).find(
            (i) => !pins.some((p) => p.labelIndex === i),
          )!
          onChange([
            ...pins,
            {
              labelIndex,
              text: '',
              anchorX: x,
              anchorY: y,
              badgeX: clamp(x + (x < 0.5 ? 0.17 : -0.17)),
              badgeY: clamp(y - 0.12),
            },
          ])
        }
      }}
      onPointerMove={(e) => {
        const current = dragging.current
        if (!current || !onChange) return
        const { x, y } = point(e)
        onChange(
          pins.map((p, i) =>
            i !== current.idx ? p : { ...p, [current.point + 'X']: x, [current.point + 'Y']: y },
          ),
        )
      }}
      onLostPointerCapture={() => {
        dragging.current = null
      }}
    >
      <img draggable={false} src={src} alt="Label the marked parts" />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        {pins.map((p) => (
          <line
            key={p.labelIndex}
            x1={p.anchorX * 100}
            y1={p.anchorY * 100}
            x2={p.badgeX * 100}
            y2={p.badgeY * 100}
            stroke="#182f29"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      {pins.map((p, i) => (
        <span key={p.labelIndex} className={review?.target === p.labelIndex ? 'pin-target' : undefined}>
          <b
            data-pin={i}
            className="anchor"
            style={{ left: p.anchorX * 100 + '%', top: p.anchorY * 100 + '%' }}
          />
          <b
            data-pin={i}
            className={review?.target === p.labelIndex && !review.answer ? 'masked' : ''}
            style={{ left: p.badgeX * 100 + '%', top: p.badgeY * 100 + '%' }}
          >
            {badgeText(p)}
          </b>
        </span>
      ))}
    </div>
  )
}
export function ImageOcclusionCardView({ card, answer }: { card: Card; answer: boolean }) {
  const p = card.occlusionPayload!,
    label = p.labels.find((x) => x.labelIndex === p.labelIndex)
  const example = detail(card, 'example')
  return (
    <ReviewFace
      card={card}
      variant="occlusion-face"
      artwork={
        <Pins
          src={mediaUrl(p.imageUrl)}
          pins={p.labels}
          review={{ target: p.labelIndex, answer, hideOthers: p.hideOtherLabels }}
        />
      }
    >
      <span className="eyebrow">Name the highlighted part</span>
      {!answer ? (
        <>
          <h2 className="sentence">{String(card.fields?.front || 'What is hidden here?')}</h2>
          <p>Identify the part marked {String(p.labelIndex).padStart(2, '0')}.</p>
        </>
      ) : (
        <>
          <h3 className="word">{label?.text}</h3>
          <div className="pronunciation">
            <Listen compact />
            {pronunciation(card)}
          </div>
          <hr />
          {Boolean(card.fields?.back) && <p className="definition">{String(card.fields.back)}</p>}
          {example && <p className="example">{example}</p>}
        </>
      )}
    </ReviewFace>
  )
}
