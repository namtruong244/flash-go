import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Plus, SlidersHorizontal, X } from 'lucide-react'
import { api, refresh, useTypes } from '../../api/client'
import type { Block, NoteType, Values } from '../../api/models'
import { Btn, Head, Label, Loading, Modal, Problem, useAction, useToast } from '../../design-system'
import { Range } from '../../design-system/controls'
import { ManageFields, Sortable } from './ManageFieldsPage'
import { TemplateCode, validate } from './TemplateCodePage'
import { TemplatePreview } from './TemplatePreview'
export default function CardLayoutStudio() {
  const { id } = useParams(),
    types = useTypes(),
    t = types.data?.noteTypes?.find((t) => t.noteTypeId === id)
  if (!t)
    return types.isLoading ? <Loading /> : <Problem error={types.error || 'Note type not found.'} />
  return (
    <>
      <Head title={t.name} label={<Link to="/note-types">← Note types</Link>}>
        <Link className="btn plain" to={'/notes/new?type=' + id}>
          Add note +
        </Link>
      </Head>
      <Studio type={t} values={Object.fromEntries(t.fields.map((f) => [f.fieldId, f.name]))} />
    </>
  )
}
type Side = 'frontBlocks' | 'backBlocks'
export function Studio({
  type,
  values,
  media,
  onUpdate,
}: {
  type: NoteType
  values: Values
  media?: Record<string, string>
  onUpdate?: (v: NoteType) => void
}) {
  const [nt, set] = useState(type),
    [template, edit] = useState(type.templates[0]),
    [modal, open] = useState(''),
    [name, rename] = useState(''),
    [index, pick] = useState(0),
    [where, side] = useState<Side>('backBlocks'),
    a = useAction(),
    toast = useToast()
  const url = '/note-types/' + nt.noteTypeId + '/templates'
  function changed(t: NoteType, id = template.templateId) {
    set(t)
    edit(t.templates.find((x) => x.templateId === id) || t.templates[0])
    void refresh()
    onUpdate?.(t)
  }
  function add(to: Side, id: string) {
    if (!nt.fields.some((f) => f.fieldId === id) || template[to]?.some((b) => b.fieldId === id)) return
    edit({
      ...template,
      [to]: [
        ...(template[to] || []),
        { fieldId: id, style: 'plain', fontSizePx: 17, backgroundToken: 'paper' },
      ],
    })
  }
  const close = () => open('')
  const error = validate(template, nt.fields)
  const block = template[where]?.[index]
  function style(change: Partial<Block>) {
    edit({
      ...template,
      [where]: template[where].map((b, i) => (i === index ? { ...b, ...change } : b)),
    })
  }
  const previews = (
    <div className="two">
      {[false, true].map((back) => (
        <div className="paper stack example-card" key={String(back)}>
          <div className="eyebrow">{back ? 'Back' : 'Front'}</div>
          <TemplatePreview
            template={template}
            fields={values}
            definitions={nt.fields}
            back={back}
            media={media}
          />
        </div>
      ))}
    </div>
  )
  return (
    <section className="paper pad stack">
      <div className="row spread wrap">
        <h2 className="compact-heading">Card layout</h2>
        <Btn className="compact" tone="plain" icon={null} onClick={() => open('fields')}>
          Manage fields
        </Btn>
      </div>
      <div className="row wrap">
        <select
          aria-label="Card template"
          value={template.templateId}
          onChange={(e) => edit(nt.templates.find((t) => t.templateId === e.target.value)!)}
        >
          {nt.templates.map((t) => (
            <option key={t.templateId} value={t.templateId}>
              {t.name}
            </option>
          ))}
        </select>
        <button onClick={() => open('new')}>
          <Plus size={16} /> Add template
        </button>
        <button onClick={() => edit({ ...template, useCustomHtml: !template.useCustomHtml })}>
          {template.useCustomHtml ? 'Visual editor' : 'HTML / CSS'}
        </button>
      </div>
      <Label label="Template name">
        <input
          maxLength={80}
          value={template.name}
          onChange={(e) => edit({ ...template, name: e.target.value })}
        />
      </Label>
      {(nt.kind === 'type_answer' || template.typeAnswerFieldId) && (
        <Label label="Type answer field">
          <select
            value={template.typeAnswerFieldId || ''}
            onChange={(e) => edit({ ...template, typeAnswerFieldId: e.target.value })}
          >
            {nt.fields
              .filter((f) => ['text', 'rich_text'].includes(f.type))
              .map((f) => (
                <option key={f.fieldId} value={f.fieldId}>
                  {f.name}
                </option>
              ))}
          </select>
        </Label>
      )}
      {template.useCustomHtml ? (
        <TemplateCode template={template} fields={nt.fields} change={edit} />
      ) : (
        <>
          <small>Drag fields onto either side. Drag the handles to reorder them.</small>
          <div className="row wrap">
            {nt.fields.map((f) => (
              <span
                key={f.fieldId}
                className="tag"
                draggable
                onDragStart={(e) => e.dataTransfer.setData('text/plain', f.fieldId)}
              >
                {f.name}
              </span>
            ))}
          </div>
          <div className="two">
            {(['frontBlocks', 'backBlocks'] as const).map((s) => (
              <section
                className="stack dropzone"
                key={s}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  add(s, e.dataTransfer.getData('text/plain'))
                }}
              >
                <span className="eyebrow">{s === 'frontBlocks' ? 'Front' : 'Back'}</span>
                <Sortable
                  items={template[s] || []}
                  change={(items) => edit({ ...template, [s]: items })}
                >
                  {(b, i) => (
                    <>
                      <button
                        className="grow text-left"
                        onClick={() => {
                          side(s)
                          pick(i)
                          open('style')
                        }}
                      >
                        {nt.fields.find((f) => f.fieldId === b.fieldId)?.name}{' '}
                        <SlidersHorizontal size={15} />
                      </button>
                      <button
                        aria-label="Remove block"
                        onClick={() => edit({ ...template, [s]: template[s].filter((m) => m !== b) })}
                      >
                        <X size={15} />
                      </button>
                    </>
                  )}
                </Sortable>
                <select
                  aria-label={'Add block to ' + s}
                  value=""
                  onChange={(e) => add(s, e.target.value)}
                >
                  <option value="">+ Add block</option>
                  {nt.fields
                    .filter((f) => !template[s]?.some((b) => b.fieldId === f.fieldId))
                    .map((f) => (
                      <option key={f.fieldId} value={f.fieldId}>
                        {f.name}
                      </option>
                    ))}
                </select>
              </section>
            ))}
          </div>
        </>
      )}
      {previews}
      <Problem error={a.error} />
      <div className="row spread wrap">
        <button onClick={() => open('preview')}>Preview both sides</button>
        <Btn
          disabled={a.busy || !!error}
          onClick={() =>
            a.run(async () => {
              const r = await api<{ noteType: NoteType }>(
                url + '/' + template.templateId,
                'PUT',
                template,
              )
              changed(r.noteType)
              toast('Card layout saved.')
            })
          }
        >
          Save template
        </Btn>
      </div>
      {modal === 'fields' && <ManageFields type={nt} save={changed} onClose={close} />}
      {modal === 'new' && (
        <Modal title="Add template" onClose={close}>
          <Label label="Name">
            <input value={name} onChange={(e) => rename(e.target.value)} />
          </Label>
          <p>Start with a copy of {template.name}.</p>
          <Problem error={a.error} />
          <Btn
            disabled={a.busy || !name.trim()}
            onClick={() =>
              a.run(async () => {
                const r = await api<NoteType>(url, 'POST', { ...template, templateId: undefined, name })
                changed(r, r.templates.at(-1)!.templateId)
                rename('')
                close()
              })
            }
          >
            Add template
          </Btn>
        </Modal>
      )}
      {modal === 'preview' && (
        <Preview
          templates={nt.templates.map((t) => (t.templateId === template.templateId ? template : t))}
          initial={nt.templates.findIndex((t) => t.templateId === template.templateId)}
          fields={nt.fields}
          values={values}
          media={media}
          close={close}
        />
      )}
      {modal === 'style' && block && (
        <Modal title="Field appearance" onClose={close}>
          <Label label="Block style">
            <select
              value={block.style || 'plain'}
              onChange={(e) => style({ style: e.target.value as Block['style'] })}
            >
              {['plain', 'callout', 'quote', 'badge'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Label>
          <Label label="Font">
            <select
              value={block.fontFamily || 'Poppins'}
              onChange={(e) => style({ fontFamily: e.target.value })}
            >
              {['Poppins', 'Noto Sans JP', 'IBM Plex Mono', 'Inter'].map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </Label>
          <Label label={'Size · ' + (block.fontSizePx || 17) + 'px'}>
            <Range
              min={12}
              max={72}
              value={block.fontSizePx || 17}
              onChange={(e) => style({ fontSizePx: +e.target.value })}
            />
          </Label>
          <Label label="Background">
            <select
              value={block.backgroundToken || 'paper'}
              onChange={(e) => style({ backgroundToken: e.target.value })}
            >
              {['surface', 'paper', 'sage', 'mint', 'lime', 'amber'].map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </Label>
          <Btn onClick={close}>Done</Btn>
        </Modal>
      )}
    </section>
  )
}
function Preview({
  templates,
  initial,
  fields,
  values,
  media,
  close,
}: {
  templates: NoteType['templates']
  initial: number
  fields: NoteType['fields']
  values: Values
  media?: Record<string, string>
  close: () => void
}) {
  const [index, pick] = useState(Math.max(0, initial)),
    [back, flip] = useState(false)
  const shown = templates[index]
  function move(n: number) {
    pick(n)
    flip(false)
  }
  return (
    <Modal wide title="Card preview" onClose={close}>
      <div className="row spread">
        <strong>
          {shown.name} · {index + 1} / {templates.length}
        </strong>
        <span className="tag">{back ? 'Back' : 'Front'}</span>
      </div>
      <div className="paper stack example-card">
        <TemplatePreview
          template={shown}
          fields={values}
          definitions={fields}
          back={back}
          media={media}
        />
      </div>
      <div className="row spread">
        <button disabled={index === 0} onClick={() => move(index - 1)}>
          Previous
        </button>
        <Btn onClick={() => flip(!back)}>{back ? 'Show front' : 'Show back'}</Btn>
        <button disabled={index === templates.length - 1} onClick={() => move(index + 1)}>
          Next
        </button>
      </div>
    </Modal>
  )
}
