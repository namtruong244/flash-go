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
import type { Field, NoteType } from '../../api/models'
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
}: {
  type: NoteType
  save: (type: NoteType) => void
  onClose: () => void
}) {
  const [fields, set] = useState(type.fields),
    [mode, toggle] = useState(''),
    [selected, pick] = useState<Field>(),
    [name, rename] = useState(''),
    [kind, select] = useState('text'),
    [side, show] = useState('back'),
    [required, requireField] = useState(false),
    [hide, setHide] = useState(true),
    a = useAction()
  const url = '/note-types/' + type.noteTypeId + '/fields'
  function sync(nt: NoteType) {
    save(nt)
    set(nt.fields)
    toggle('')
    rename('')
  }
  function patch(f: Field, change: Partial<Field>) {
    set(fields.map((v) => (v === f ? { ...f, ...change } : v)))
  }
  if (mode === 'add')
    return (
      <Modal title="Add field" onClose={() => toggle('')}>
        <Label label="Name">
          <input required maxLength={60} value={name} onChange={(e) => rename(e.target.value)} />
        </Label>
        <Label label="Type">
          <select value={kind} onChange={(e) => select(e.target.value)}>
            {types.map((k) => (
              <option key={k} value={k}>
                {k.replace('_', ' ')}
              </option>
            ))}
          </select>
        </Label>
        <Label label="Show on">
          <select value={side} onChange={(e) => show(e.target.value)}>
            <option value="front">Front</option>
            <option value="back">Back</option>
            <option value="none">Neither side</option>
          </select>
        </Label>
        <Toggle label="Required" value={required} onChange={requireField} />
        <Toggle label="Hide when empty" value={hide} onChange={setHide} />
        <Problem error={a.error} />
        <Btn
          disabled={!name.trim() || a.busy}
          onClick={() =>
            a.run(async () =>
              sync(
                await api<NoteType>(url, 'POST', {
                  name,
                  type: kind,
                  required,
                  hideWhenEmpty: hide,
                  showOnSide: side,
                  showOnTemplateId: type.templates[0].templateId,
                }),
              ),
            )
          }
        >
          Add field
        </Btn>
      </Modal>
    )
  if (mode === 'remove' && selected)
    return (
      <Modal title="Remove field?" onClose={() => toggle('')}>
        <p>
          Remove “{selected.name}” from all templates? Affected templates:{' '}
          {type.templates
            .filter((t) =>
              [...(t.frontBlocks || []), ...(t.backBlocks || [])].some(
                (b) => b.fieldId === selected.fieldId,
              ),
            )
            .map((t) => t.name)
            .join(', ') || 'none'}
          . Its values in {selected.notesWithData || 0} notes will be permanently lost. This cannot be
          undone.
        </p>
        <Problem error={a.error} />
        <Btn
          tone="danger"
          disabled={a.busy}
          onClick={() =>
            a.run(async () =>
              sync((await api<{ noteType: NoteType }>(url + '/' + selected.fieldId, 'DELETE')).noteType),
            )
          }
        >
          Remove field
        </Btn>
      </Modal>
    )
  return (
    <Modal wide title="Manage fields" onClose={onClose}>
      <div className="row spread">
        <p>
          {type.name} · {fields.length} fields
        </p>
        <Btn tone="plain" icon={Plus} onClick={() => toggle('add')}>
          Add field
        </Btn>
      </div>
      <Sortable items={fields} change={set}>
        {(f) => (
          <div className="grow">
            <div className="row">
              <input
                aria-label="Field name"
                className="grow"
                value={f.name}
                onChange={(e) => patch(f, { name: e.target.value })}
              />
              <select
                aria-label="Field type"
                value={f.type}
                onChange={(e) => patch(f, { type: e.target.value as Field['type'] })}
              >
                {types.map((k) => (
                  <option key={k} value={k}>
                    {k.replace('_', ' ')}
                  </option>
                ))}
              </select>
              <button
                disabled={fields.length < 2}
                onClick={() => {
                  pick(f)
                  toggle('remove')
                }}
                aria-label={'Remove ' + f.name}
              >
                <Trash2 size={18} />
              </button>
            </div>
            <div className="row wrap">
              <Toggle
                label="Required"
                value={f.required}
                onChange={(required) => patch(f, { required })}
              />
              <Toggle
                label="Hide when empty"
                value={f.hideWhenEmpty}
                onChange={(hideWhenEmpty) => patch(f, { hideWhenEmpty })}
              />
              <small>
                {f.notesWithData || 0} notes ·{' '}
                {
                  type.templates.filter((t) =>
                    [...(t.frontBlocks || []), ...(t.backBlocks || [])].some(
                      (b) => b.fieldId === f.fieldId,
                    ),
                  ).length
                }{' '}
                templates
              </small>
            </div>
          </div>
        )}
      </Sortable>
      <Problem error={a.error} />
      <Btn
        disabled={a.busy}
        onClick={() =>
          a.run(async () => {
            sync(
              await api<NoteType>(url, 'PUT', { fields: fields.map((f, order) => ({ ...f, order })) }),
            )
            onClose()
          })
        }
      >
        Save fields
      </Btn>
    </Modal>
  )
}
