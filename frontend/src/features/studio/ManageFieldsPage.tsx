import { useState, type ReactNode } from 'react'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  closestCenter,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  useSortable,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, Trash2, Plus } from 'lucide-react'
import { Btn, Modal, Problem, Label, Toggle, useAction } from '../../design-system'
import type { Field, NoteType, Values } from '../../api/models'
import { TemplatePreview } from './TemplatePreview'
import { api } from '../../api/client'
const types = ['text', 'rich_text', 'number', 'list', 'image', 'audio']
function Handle({ id, children }: { id: string; children: ReactNode }) {
  const { setNodeRef, transform, transition, attributes, listeners } = useSortable({ id })
  return (
    <div
      className="row sort-item"
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        style={{ touchAction: 'none' }}
        aria-label="Drag to reorder"
      >
        <GripVertical />
      </button>
      {children}
    </div>
  )
}
export function Sortable<T extends { fieldId: string }>({
  items,
  change,
  children,
}: {
  items: T[]
  change: (items: T[]) => void
  children: (t: T, i: number) => ReactNode
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const ids = items.map((f) => f.fieldId)
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={({ active, over }) => {
        if (over && active.id !== over.id)
          change(arrayMove(items, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))))
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {items.map((f, i) => (
          <Handle id={f.fieldId} key={f.fieldId}>
            {children(f, i)}
          </Handle>
        ))}
      </SortableContext>
    </DndContext>
  )
}
export function ManageFields({
  type,
  save,
  onClose,
  initialMode = '',
  values = {},
  setInitialValue,
}: {
  type: NoteType
  save: (type: NoteType) => void
  onClose: () => void
  initialMode?: string
  values?: Values
  setInitialValue?: (id: string, value: unknown) => void
}) {
  const [fields, set] = useState(type.fields),
    [mode, toggle] = useState(initialMode),
    [current, pick] = useState(type.fields[0]?.fieldId),
    [name, rename] = useState(''),
    [kind, select] = useState('text'),
    [value, fill] = useState(''),
    [side, show] = useState('back'),
    [required, requireField] = useState(false),
    [hide, setHide] = useState(true),
    a = useAction()
  const url = '/note-types/' + type.noteTypeId + '/fields'
  const selected = fields.find((f) => f.fieldId === current) || fields[0]
  const usage = (f: Field) =>
    type.templates.filter((t) =>
      [...(t.frontBlocks || []), ...(t.backBlocks || [])].some((b) => b.fieldId === f.fieldId),
    )
  const changed = JSON.stringify(fields) !== JSON.stringify(type.fields)
  const supportsValue = kind !== 'image' && kind !== 'audio'
  const inputValue =
    kind === 'list' ? value.split(',').map((x) => x.trim()) : kind === 'number' ? +value : value
  function sync(nt: NoteType) {
    save(nt)
    set(nt.fields)
    toggle('')
    rename('')
    fill('')
  }
  function patch(f: Field, change: Partial<Field>) {
    set(fields.map((v) => (v === f ? { ...f, ...change } : v)))
  }
  function back() {
    a.setError('')
    if (initialMode === 'add') onClose()
    else toggle('')
  }
  if (mode === 'add') {
    const template = type.templates[0]
    return (
      <Modal title="Add field" wide onClose={back}>
        <div className="fields-board add-field">
          <div className="stack">
            <Label label="Name">
              <input required maxLength={60} value={name} onChange={(e) => rename(e.target.value)} />
            </Label>
            <Label label="Type">
              <select
                value={kind}
                onChange={(e) => {
                  select(e.target.value)
                  fill('')
                }}
              >
                {types.map((k) => (
                  <option key={k} value={k}>
                    {k.replace('_', ' ')}
                  </option>
                ))}
              </select>
            </Label>
            {supportsValue && (
              <Label label={setInitialValue ? 'Value for this note' : 'Preview value'}>
                <input
                  type={kind === 'number' ? 'number' : 'text'}
                  maxLength={4000}
                  value={value}
                  onChange={(e) => fill(e.target.value)}
                />
              </Label>
            )}
            <Label label="Show on">
              <select value={side} onChange={(e) => show(e.target.value)}>
                <option value="front">Front</option>
                <option value="back">Back</option>
                <option value="none">Neither side</option>
              </select>
            </Label>
            <Toggle label="Required" value={required} onChange={requireField} />
            <Toggle label="Hide when empty" value={hide} onChange={setHide} />
            <small>
              All {type.name} notes get this field.{' '}
              {setInitialValue
                ? 'Only this draft gets the value above.'
                : 'Preview values are not saved.'}
            </small>
            <Problem error={a.error} />
            <div className="row spread wrap">
              <button type="button" onClick={back}>
                Cancel
              </button>
              <Btn
                disabled={!name.trim()}
                pending={a.busy}
                icon={Plus}
                onClick={() =>
                  a.run(async () => {
                    const updated = await api<NoteType>(url, 'POST', {
                      name,
                      type: kind,
                      required,
                      hideWhenEmpty: hide,
                      showOnSide: side,
                      showOnTemplateId: template.templateId,
                    })
                    const field = updated.fields.find(
                      (f) => !fields.some((x) => x.fieldId === f.fieldId),
                    )
                    if (field) {
                      pick(field.fieldId)
                      if (value && supportsValue) setInitialValue?.(field.fieldId, inputValue)
                    }
                    sync(updated)
                    if (initialMode === 'add') onClose()
                  })
                }
              >
                Add field
              </Btn>
            </div>
          </div>
          <aside className="stack">
            <h3>Card layout</h3>
            <p>The highlighted block shows where your new field will appear.</p>
            <div className="two">
              {['front', 'back'].map((which) => (
                <section key={which} className="paper stack example-card">
                  <span className="eyebrow">{which}</span>
                  <TemplatePreview
                    template={template}
                    fields={values}
                    definitions={type.fields}
                    back={which === 'back'}
                  />
                  {side === which && (
                    <div className="new-field-preview">
                      <span className="eyebrow">{name || 'New field'}</span>
                      <p>{value || kind.replace('_', ' ')}</p>
                    </div>
                  )}
                </section>
              ))}
            </div>
          </aside>
        </div>
      </Modal>
    )
  }
  if (mode === 'remove' && selected)
    return (
      <Modal title={'Delete ' + selected.name + '?'} onClose={back}>
        <p className="delete-field">This removes the field from all {type.name} notes.</p>
        <p>
          {selected.notesWithData || 0} saved values will be lost. Affected templates:{' '}
          {usage(selected)
            .map((t) => t.name)
            .join(', ') || 'none'}
          . This cannot be undone.
        </p>
        <Problem error={a.error} />
        <div className="row spread wrap">
          <Btn tone="plain" icon={null} onClick={back}>
            Cancel
          </Btn>
          <Btn
            tone="danger"
            icon={Trash2}
            pending={a.busy}
            onClick={() =>
              a.run(async () =>
                sync(
                  (await api<{ noteType: NoteType }>(url + '/' + selected.fieldId, 'DELETE')).noteType,
                ),
              )
            }
          >
            Remove field
          </Btn>
        </div>
      </Modal>
    )
  return (
    <Modal wide title="Manage fields" onClose={onClose}>
      <div className="fields-board">
        <div className="stack">
          <div className="row spread">
            <h3>{type.name} fields</h3>
            <Btn icon={Plus} disabled={changed || a.busy} onClick={() => toggle('add')}>
              Add field
            </Btn>
          </div>
          <p>Drag to change the order in the note editor. Card layouts stay in place.</p>
          <div className="field-table">
            <div className="field-row eyebrow">
              <span>Field</span>
              <span>Type</span>
              <span>Used on</span>
              <span>Notes with data</span>
            </div>
            <Sortable items={fields} change={set}>
              {(f) => (
                <div className="field-row grow" data-active={selected === f}>
                  <input
                    aria-label="Field name"
                    maxLength={60}
                    value={f.name}
                    onFocus={() => pick(f.fieldId)}
                    onChange={(e) => patch(f, { name: e.target.value })}
                  />
                  <span>{f.type.replace('_', ' ')}</span>
                  <span>{usage(f).length} cards</span>
                  <span>{f.notesWithData || 0}</span>
                  <button
                    disabled={changed || a.busy || fields.length < 2}
                    aria-label={'Remove ' + f.name}
                    onClick={() => {
                      pick(f.fieldId)
                      toggle('remove')
                    }}
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              )}
            </Sortable>
          </div>
          <small>
            {fields.length} fields · {type.templates.length} card templates
          </small>
        </div>
        <aside className="stack">
          <h3>Field settings</h3>
          <Label label="Name">
            <input
              maxLength={60}
              value={selected.name}
              onChange={(e) => patch(selected, { name: e.target.value })}
            />
          </Label>
          <Label label="Field type">
            <select
              value={selected.type}
              disabled={[
                'front',
                'back',
                'audio',
                'image',
                'reading',
                'hint',
                'reverse',
                'example',
              ].includes(selected.fieldId)}
              onChange={(e) => patch(selected, { type: e.target.value as Field['type'] })}
            >
              {types.map((k) => (
                <option key={k} value={k}>
                  {k.replace('_', ' ')}
                </option>
              ))}
            </select>
          </Label>
          <Toggle
            label="Required"
            value={selected.required}
            onChange={(required) => patch(selected, { required })}
          />
          <Toggle
            label="Hide when empty"
            value={selected.hideWhenEmpty}
            onChange={(hideWhenEmpty) => patch(selected, { hideWhenEmpty })}
          />
          <hr />
          <span className="eyebrow">Template usage</span>
          <p>
            {usage(selected)
              .map((t) => t.name)
              .join(', ') || 'Not used in a card layout.'}
          </p>
          <small>
            {changed
              ? 'Save your changes before adding or removing a field.'
              : 'Select a field name on the left to edit its settings.'}
          </small>
          <Problem error={a.error} />
          <Btn
            pending={a.busy}
            onClick={() =>
              a.run(async () => {
                sync(
                  await api<NoteType>(url, 'PUT', {
                    fields: fields.map((f, order) => ({ ...f, order })),
                  }),
                )
                onClose()
              })
            }
          >
            Save fields
          </Btn>
        </aside>
      </div>
    </Modal>
  )
}
