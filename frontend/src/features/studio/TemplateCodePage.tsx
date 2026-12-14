import { useRef, useState, type ReactNode } from 'react'
import Mustache from 'mustache'
import type { Template, Field, Values } from '../../api/models'
import { Problem } from '../../design-system'
import { safeCss, TemplatePreview } from './TemplatePreview'
export function validate(t: Template, fields: Field[]) {
  if (!t.useCustomHtml) return ''
  for (const html of [t.frontHtml || '', t.backHtml || '']) {
    try {
      Mustache.parse(html)
    } catch {
      return 'Check the Mustache syntax.'
    }
    for (const m of html.matchAll(/\{\{[#^/!&]?\s*([^{}]+?)\s*\}\}/g)) {
      if (!fields.some((f) => f.name === m[1] || f.fieldId === m[1])) return 'Missing field: ' + m[1]
    }
  }
  if (t.css && t.css.trim() && !safeCss(t.css))
    return 'Use simple class selectors and inline CSS properties only.'
  return ''
}
export function TemplateCode({
  template: t,
  change,
  fields,
  values,
  media,
  preview,
}: {
  values: Values
  media?: Record<string, string>
  preview: ReactNode
  template: Template
  change: (t: Template) => void
  fields: Field[]
}) {
  const [tab, select] = useState<'frontHtml' | 'backHtml' | 'css'>('frontHtml'),
    code = t[tab] || '',
    ref = useRef<HTMLTextAreaElement>(null),
    error = validate(t, fields)
  return (
    <div className="template-code">
      <div className="stack code-panel">
        <div className="row wrap">
          {(['frontHtml', 'backHtml', 'css'] as const).map((v) => (
            <button
              className={'btn compact ' + (tab === v ? 'ink' : 'plain')}
              key={v}
              type="button"
              onClick={() => select(v)}
            >
              {v === 'css' ? 'CSS' : v === 'frontHtml' ? 'Front' : 'Back'}
            </button>
          ))}
          {tab !== 'css' && (
            <select
              aria-label="Insert field"
              value=""
              onChange={(e) => {
                const box = ref.current!,
                  a = box.selectionStart,
                  b = box.selectionEnd,
                  insert = '{{' + e.target.value + '}}'
                change({ ...t, [tab]: code.slice(0, a) + insert + code.slice(b) })
                requestAnimationFrame(() => {
                  box.focus()
                  box.setSelectionRange(a + insert.length, a + insert.length)
                })
              }}
            >
              <option value="">Insert field</option>
              {fields.map((f) => (
                <option key={f.fieldId}>{f.name}</option>
              ))}
            </select>
          )}
        </div>
        <textarea
          className="code"
          maxLength={16384}
          aria-label="Template code"
          spellCheck={false}
          value={code}
          ref={ref}
          onChange={(e) => change({ ...t, [tab]: e.target.value })}
        />
        {error ? <Problem error={error} /> : <span className="tag">Valid template</span>}
      </div>
      <aside className="stack">
        <div className="row spread">
          <span className="eyebrow">Live preview</span>
          <span>{tab === 'backHtml' ? 'Back' : 'Front'}</span>
        </div>
        <div className="preview-canvas">
          <TemplatePreview
            template={t}
            back={tab === 'backHtml'}
            fields={values}
            definitions={fields}
            media={media}
          />
        </div>
        {preview}
      </aside>
    </div>
  )
}
