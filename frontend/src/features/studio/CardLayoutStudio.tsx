import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Plus, SlidersHorizontal, X, Eye, CodeXml, Check, ImagePlus } from 'lucide-react'
import { api, refresh, useTypes } from '../../api/client'
import type { Block, NoteType, Values } from '../../api/models'
import { Btn, Head, Label, Loading, Modal, Problem, useAction, useToast } from '../../design-system'
import { DraftSide, type Draft } from './DraftSide'
import './studio.css'
import { ManageFields, Sortable } from './ManageFieldsPage'
import { TemplateCode, validate } from './TemplateCodePage'
import { TemplatePreview } from './TemplatePreview'
export default function CardLayoutStudio() {
  const { id } = useParams(),
    [search] = useSearchParams(),
    types = useTypes(),
    t = types.data?.noteTypes?.find((t) => t.noteTypeId === id)
  if (!t)
    return types.isPending ? (
      <Loading />
    ) : (
      <Problem
        error={types.error || 'Note type not found.'}
        retry={types.error ? types.refetch : undefined}
      />
    )
  return (
    <>
      <Head title={t.name} label={<Link to="/note-types">← Note types</Link>}>
        <Link className="btn plain" to={'/notes/new?type=' + id}>
          Add note +
        </Link>
      </Head>
      <Studio
        fieldsOpen={search.has('fields')}
        type={t}
        values={Object.fromEntries(t.fields.map((f) => [f.fieldId, f.name]))}
      />
    </>
  )
}
type Side = 'frontBlocks' | 'backBlocks'
export function Studio({
  type,
  values,
  media,
  onUpdate,
  draft,
  onLayoutDirty,
  fieldsOpen,
}: {
  type: NoteType
  values: Values
  media?: Record<string, string>
  draft?: Draft
  onLayoutDirty?: (v: boolean) => void
  fieldsOpen?: boolean
  onUpdate?: (v: NoteType) => void
}) {
  const [nt, set] = useState(type),
    [template, edit] = useState(type.templates[0]),
    [modal, open] = useState(fieldsOpen ? 'fields' : ''),
    [typed, setTyped] = useState(''),
    [from, front] = useState(''),
    [to, backField] = useState(''),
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
  const specialized =
    draft && ['type_answer', 'cloze', 'kanji_builder', 'image_occlusion'].includes(nt.kind)
  const dirty =
    JSON.stringify(nt.templates.find((t) => t.templateId === template.templateId)) !==
    JSON.stringify(template)
  useEffect(() => {
    onLayoutDirty?.(dirty)
  }, [dirty, onLayoutDirty])
  const resetButton = dirty && (
    <button
      type="button"
      disabled={a.busy}
      onClick={() => {
        edit(nt.templates.find((t) => t.templateId === template.templateId) || nt.templates[0])
        a.setError('')
      }}
    >
      Reset template
    </button>
  )
  const saveButton = (
    <Btn
      icon={Check}
      disabled={a.busy || !!error || !template.name.trim()}
      pending={a.active === 'save'}
      onClick={() =>
        a.run(async () => {
          const r = await api<{ noteType: NoteType }>(url + '/' + template.templateId, 'PUT', template)
          changed(r.noteType)
          toast('Card layout saved.')
        }, 'save')
      }
    >
      Save template
    </Btn>
  )
  const previewButton = (
    <Btn className="compact preview-btn" tone="plain" icon={Eye} onClick={() => open('preview')}>
      Preview both sides
    </Btn>
  )
  const codeButton = (
    <button type="button" onClick={() => edit({ ...template, useCustomHtml: !template.useCustomHtml })}>
      <CodeXml size={18} /> {template.useCustomHtml ? 'Visual editor' : 'HTML / CSS'}
    </button>
  )
  const tabs =
    nt.kind === 'cloze' && draft?.gaps.length
      ? draft.gaps.map((g, i) => (
          <button
            key={g.gapIndex}
            aria-pressed={i === draft.activeGap}
            onClick={() => draft.selectGap(i)}
          >
            {String(g.gapIndex).padStart(2, '0')} · {g.answer}
          </button>
        ))
      : nt.kind === 'image_occlusion' && draft?.pins.length
        ? draft.pins.map((pin, i) => (
            <button
              key={pin.labelIndex}
              aria-pressed={i === draft.activeLabel}
              onClick={() => draft.selectLabel(i)}
            >
              {String(pin.labelIndex).padStart(2, '0')} · {pin.text || 'Label'}
            </button>
          ))
        : nt.templates.map((t, i) => (
            <button
              key={t.templateId}
              aria-pressed={template.templateId === t.templateId}
              disabled={dirty && t.templateId !== template.templateId}
              onClick={() => {
                if (!dirty) edit(t)
              }}
            >
              {String(i + 1).padStart(2, '0')} · {t.name}
            </button>
          ))
  const help = {
    type_answer: 'Drag fields onto either side. Choose which field to check against the typed answer.',
    image_occlusion: 'Position a label on the photo. Each label creates a card with its own answer.',
    cloze: 'Select text to create gaps. Drag extra fields onto the front or back of each card.',
    kanji_builder:
      'Choose the answer field and add distractors. Drag supporting fields onto either side.',
  }
  return (
    <section
      className={
        'paper studio ' +
        (draft ? 'embedded' : 'standalone') +
        (template.useCustomHtml ? ' with-code' : '')
      }
    >
      {!template.useCustomHtml && (
        <>
          <div className="row wrap spread studio-top">
            <h2 className="compact-heading">Card layout</h2>
            {!draft && (
              <Btn
                className="compact"
                tone="plain"
                icon={null}
                disabled={dirty}
                onClick={() => open('fields')}
              >
                Manage fields
              </Btn>
            )}
            {resetButton}
            {dirty && draft && saveButton}
            {previewButton}
          </div>
          <p className="layout-hint">
            {help[nt.kind as keyof typeof help] ||
              'Drag fields onto either side. Drag the handles to reorder them.'}
          </p>
          <div className="row wrap template-bar">
            <div className="row tab-list">{tabs}</div>
            <button
              type="button"
              disabled={dirty || a.busy}
              onClick={() => {
                front('')
                backField('')
                open('new')
              }}
            >
              <Plus size={17} /> Add template
            </button>
            {codeButton}
          </div>
          {!draft && (
            <div className="row wrap studio-details">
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
              {saveButton}
            </div>
          )}
          {!draft && (
            <div className="row wrap block-palette">
              {nt.fields.map((f) => (
                <span
                  key={f.fieldId}
                  draggable
                  className="tag"
                  onDragStart={(e) => e.dataTransfer.setData('text/plain', f.fieldId)}
                >
                  {f.name}
                </span>
              ))}
            </div>
          )}
          <div className="two layout-sides">
            {(['frontBlocks', 'backBlocks'] as const).map((s) => {
              const back = s === 'backBlocks'
              const blocks = (
                <Sortable
                  items={template[s] || []}
                  change={(items) => edit({ ...template, [s]: items })}
                >
                  {(b, i) => {
                    const field = nt.fields.find((f) => f.fieldId === b.fieldId)
                    const value = values[b.fieldId]
                    const single = { ...template, [s]: [b] }
                    return (
                      <div
                        data-field={b.fieldId}
                        className={'layout-content grow ' + (field?.type || '')}
                      >
                        <div className="row">
                          <button
                            className="grow row spread text-left eyebrow"
                            onClick={() => {
                              side(s)
                              pick(i)
                              open('style')
                            }}
                          >
                            {field?.name}
                            <SlidersHorizontal size={15} />
                          </button>
                          <button
                            aria-label="Remove block"
                            onClick={() =>
                              edit({ ...template, [s]: template[s].filter((m) => m !== b) })
                            }
                          >
                            <X size={15} />
                          </button>
                        </div>
                        {!specialized &&
                          (value !== undefined && value !== '' ? (
                            <TemplatePreview
                              template={single}
                              fields={values}
                              definitions={nt.fields}
                              back={back}
                              media={media}
                            />
                          ) : field?.type === 'image' ? (
                            <div className="photo-slot">
                              <ImagePlus />
                              Choose an image
                            </div>
                          ) : (
                            <small>{field?.name}</small>
                          ))}
                      </div>
                    )
                  }}
                </Sortable>
              )
              return (
                <section
                  className="paper dropzone example-card"
                  key={s}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault()
                    add(s, e.dataTransfer.getData('text/plain'))
                  }}
                >
                  <div className="row spread side-label">
                    <span className="eyebrow">{back ? 'Back' : 'Front'}</span>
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
                  </div>
                  {specialized && draft ? (
                    <>
                      <div className="stack draft-side">
                        <DraftSide
                          type={nt}
                          draft={draft}
                          template={template}
                          edit={edit}
                          values={values}
                          back={back}
                          media={media}
                          typed={typed}
                          setTyped={setTyped}
                        />
                      </div>
                      <details>
                        <summary>Layout blocks</summary>
                        {blocks}
                      </details>
                    </>
                  ) : (
                    blocks
                  )}
                </section>
              )
            })}
          </div>
        </>
      )}
      {template.useCustomHtml && (
        <div className="code-screen">
          <div className="row spread wrap">
            <h2>Card template</h2>
            {resetButton}
            {codeButton}
            {saveButton}
          </div>
          <TemplateCode
            template={template}
            fields={nt.fields}
            change={edit}
            values={values}
            media={media}
            preview={previewButton}
          />
        </div>
      )}
      <Problem error={a.error} />
      {modal === 'fields' && <ManageFields type={nt} values={values} save={changed} onClose={close} />}
      {modal === 'new' && (
        <Modal title="Add a card" onClose={close}>
          <p className="add-template">Create another review card from the same note.</p>
          <Label label="Name">
            <input maxLength={80} value={name} onChange={(e) => rename(e.target.value)} />
          </Label>
          {(['Front', 'Back'] as const).map((s) => (
            <Label key={s} label={s}>
              <select
                value={s === 'Front' ? from : to}
                onChange={(e) => (s === 'Front' ? front : backField)(e.target.value)}
              >
                <option value="">Copy from {template.name}</option>
                {nt.fields.map((f) => (
                  <option key={f.fieldId} value={f.fieldId}>
                    {f.name}
                  </option>
                ))}
              </select>
            </Label>
          ))}
          <Problem error={a.error} />
          <Btn
            disabled={a.busy || !name.trim()}
            pending={a.active === 'add'}
            onClick={() =>
              a.run(async () => {
                const r = await api<NoteType>(url, 'POST', {
                  ...template,
                  templateId: undefined,
                  name,
                  ...((from || to) && { useCustomHtml: false }),
                  ...(from && { frontBlocks: [{ fieldId: from }] }),
                  ...(to && { backBlocks: [{ fieldId: to }] }),
                })
                changed(r, r.templates.at(-1)!.templateId)
                rename('')
                close()
              }, 'add')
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
          <p className="style-context">
            {nt.fields.find((f) => f.fieldId === block.fieldId)?.name} /{' '}
            {where === 'frontBlocks' ? 'Front' : 'Back'} of {template.name}
          </p>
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
          <div className="row">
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
            <Label label="Size">
              <select
                value={block.fontSizePx || 17}
                onChange={(e) => style({ fontSizePx: +e.target.value })}
              >
                {Array.from({ length: 61 }, (_, i) => i + 12).map((n) => (
                  <option key={n} value={n}>
                    {n} px
                  </option>
                ))}
              </select>
            </Label>
          </div>
          <fieldset>
            <legend className="eyebrow">Background</legend>
            <div className="row wrap swatches">
              {['surface', 'paper', 'sage', 'mint', 'lime', 'amber'].map((color) => (
                <button
                  type="button"
                  key={color}
                  className={'bg-' + color}
                  aria-label={color}
                  aria-pressed={(block.backgroundToken || 'paper') === color}
                  onClick={() => style({ backgroundToken: color })}
                >
                  {(block.backgroundToken || 'paper') === color && <Check size={20} />}
                </button>
              ))}
            </div>
          </fieldset>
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
    <Modal wide title="Preview card" onClose={close}>
      <div className="row spread">
        <strong>
          {shown.name} · {index + 1} / {templates.length}
        </strong>
        <span className="tag">{back ? 'Back' : 'Front'}</span>
      </div>
      <div className="paper stack example-card full-preview">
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
