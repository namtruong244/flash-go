import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, Copy, Settings2, PanelsTopLeft } from 'lucide-react'
import { api, refresh, useTypes } from '../../api/client'
import type { NoteType } from '../../api/models'
import {
  Btn,
  Head,
  Label,
  Loading,
  Modal,
  Problem,
  Toggle,
  useAction,
  useToast,
} from '../../design-system'
import { orderedTypes, typeInfo } from './TypeChooser'
export default function NoteTypes() {
  const types = useTypes(),
    [params, setParams] = useSearchParams(),
    [adding, set] = useState(params.has('create')),
    [name, rename] = useState(''),
    [cloneFromNoteTypeId, clone] = useState(''),
    [reverse, flip] = useState(false),
    a = useAction(),
    nav = useNavigate(),
    toast = useToast()
  function close() {
    set(false)
    if (params.has('create')) setParams({}, { replace: true })
    a.setError('')
    rename('')
    clone('')
    flip(false)
  }
  return (
    <div className="type-library">
      <Head label={<Link to="/decks">Decks / All decks</Link>} title="Note types">
        <Btn icon={Plus} onClick={() => set(true)}>
          Create note type
        </Btn>
      </Head>
      <Problem error={types.error} retry={types.refetch} />
      {types.isPending ? (
        <Loading variant="types" />
      ) : !types.data ? null : (
        <div className="paper table-wrap" role="region" aria-label="Note types" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Note type</th>
                <th>Fields</th>
                <th>Templates</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {orderedTypes(types.data?.noteTypes || []).map((t) => {
                const [Icon] = typeInfo(t)
                const to = '/note-types/' + t.noteTypeId
                return (
                  <tr key={t.noteTypeId}>
                    <td>
                      <strong className="row">
                        <Icon size={20} />
                        {t.name}
                      </strong>
                    </td>
                    <td>{t.fields.length}</td>
                    <td>
                      {t.kind === 'cloze'
                        ? 'Per gap'
                        : t.kind === 'image_occlusion'
                          ? 'Per label'
                          : t.templates.length}
                    </td>
                    <td>
                      <div className="row">
                        <Link to={to + '?fields=1'} className="btn plain">
                          Fields <Settings2 size={20} />
                        </Link>
                        <Link to={to} className="btn plain">
                          Card layout <PanelsTopLeft size={20} />
                        </Link>
                        <button
                          aria-label={'Copy ' + t.name}
                          title="Copy note type"
                          onClick={() => {
                            clone(t.noteTypeId)
                            rename((t.name + ' copy').slice(0, 80))
                            set(true)
                          }}
                        >
                          <Copy size={20} />
                        </button>
                        <Link
                          aria-label={'Add note with ' + t.name}
                          title="Add note"
                          to={'/notes/new?type=' + t.noteTypeId}
                        >
                          <Plus size={20} />
                        </Link>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {adding && (
        <Modal title="New note type" onClose={close}>
          <form
            className="stack create-type"
            onSubmit={(e) => {
              e.preventDefault()
              void a.run(async () => {
                const r = await api<NoteType>('/note-types', 'POST', {
                  name: name.trim(),
                  cloneFromNoteTypeId: cloneFromNoteTypeId || undefined,
                  createReverseCard: reverse,
                })
                await refresh()
                toast('Note type created.')
                nav('/note-types/' + r.noteTypeId)
              })
            }}
          >
            <p>Start from an existing layout or a blank card.</p>
            <Label label="Name">
              <input required maxLength={80} value={name} onChange={(e) => rename(e.target.value)} />
            </Label>
            <Label label="Start from">
              <select value={cloneFromNoteTypeId} onChange={(e) => clone(e.target.value)}>
                <option value="">Blank template</option>
                {types.data?.noteTypes?.map((t) => (
                  <option key={t.noteTypeId} value={t.noteTypeId}>
                    {t.name} · {t.fields.length} fields
                  </option>
                ))}
              </select>
            </Label>
            <Toggle label="Create reverse card" value={reverse} onChange={flip} />
            <p>Edit fields and templates after creating the type.</p>
            <Problem error={a.error} />
            <Btn type="submit" icon={Plus} pending={a.busy} disabled={!name.trim()}>
              Create note type
            </Btn>
          </form>
        </Modal>
      )}
    </div>
  )
}
