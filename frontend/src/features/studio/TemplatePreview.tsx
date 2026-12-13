import { AudioPreview } from '../../design-system/AudioPreview'
import { useLayoutEffect, useRef } from 'react'
import DOMPurify from 'dompurify'
import Mustache from 'mustache'
import { mediaUrl } from '../../api/client'
import type { Template, Field, Values } from '../../api/models'

export function renderSafe(source: string, fields: Record<string, string>) {
  // Untrusted templates are text-only values. Only inert formatting tags are
  // supported; media uses typed blocks and never untrusted HTML URLs.
  const html = Mustache.render(source, fields)
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      'div',
      'aside',
      'span',
      'section',
      'b',
      'strong',
      'i',
      'em',
      'u',
      's',
      'small',
      'br',
      'hr',
      'h1',
      'h2',
      'h3',
      'h4',
      'p',
      'blockquote',
      'ol',
      'ul',
      'li',
      'code',
      'pre',
      'ruby',
      'rt',
      'rp',
      'sub',
      'sup',
      'mark',
    ],
    ALLOWED_ATTR: ['class', 'lang', 'dir'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  })
}
export function safeCss(css: string) {
  // Reject resource loads, escape sequences, host targeting and nested rules.
  if (
    /[@\\]|\/\*|\b(?:url|image|image-set|expression|var|attr)\s*\(|:host|::slotted|:root|position\s*:|behavior\s*:/i.test(
      css,
    )
  )
    return ''
  return css
    .replace(/[^{}]+\{[^{}]*\}/g, (rule) =>
      /^[\w.\-#\s>,]+\{[\w\s.;:\-#%,"'()]*\}$/.test(rule) ? rule : '',
    )
    .replace(/[^}]+$/, '')
}
function Shadow({ html, css }: { html: string; css: string }) {
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = host.current!,
      root = node.shadowRoot || node.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = safeCss(css)
    const card = document.createElement('div')
    card.className = 'flash-card'
    card.innerHTML = html
    root.replaceChildren(style, card)
  }, [html, css])
  return <div className="shadow-preview" ref={host} />
}
export function TemplatePreview({
  template,
  fields,
  definitions,
  back,
  media = {},
}: {
  template: Template
  fields: Values
  definitions: Field[]
  back: boolean
  media?: Record<string, string>
}) {
  if (template.useCustomHtml) {
    const view = Object.create(null) as Record<string, string>
    for (const f of definitions) {
      const value = String(fields[f.fieldId] ?? '')
      view[f.name] = value
      view[f.fieldId] = value
    }
    try {
      return (
        <Shadow
          html={renderSafe((back ? template.backHtml : template.frontHtml) || '', view)}
          css={template.css || ''}
        />
      )
    } catch {
      return <p role="alert">Check the template syntax.</p>
    }
  }
  const blocks = (back ? template.backBlocks : template.frontBlocks) || []
  return (
    <div className="stack blocks">
      {blocks.map((block, i) => {
        const f = definitions.find((f) => f.fieldId === block.fieldId),
          value = String(fields[block.fieldId] ?? '')
        if (!value && f?.hideWhenEmpty) return null
        const src = mediaUrl(media[value])
        if (f?.type === 'image') return src ? <img key={i} alt={f.name} src={src} /> : null
        if (f?.type === 'audio') return src ? <AudioPreview compact key={i} src={src} /> : null
        return (
          <div
            key={i}
            className={
              'layout-block ' + (block.style || 'plain') + ' bg-' + (block.backgroundToken || 'paper')
            }
            style={{
              fontFamily:
                block.fontFamily === 'Noto Sans JP' ? 'Noto Sans JP Variable' : block.fontFamily,
              fontSize: block.fontSizePx,
            }}
          >
            {value}
          </div>
        )
      })}
    </div>
  )
}
