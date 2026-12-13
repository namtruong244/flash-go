import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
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
export default function NoteTypes() {
  const types = useTypes(),
    [adding, set] = useState(false),
    [name, rename] = useState(''),
    [cloneFromNoteTypeId, clone] = useState(''),
    [reverse, flip] = useState(false),
    a = useAction(),
    nav = useNavigate(),
    toast = useToast()
  return (
    <>
      <Head label={<Link to="/decks">Decks / Library tools</Link>} title="Note types">
        <Btn icon={Plus} onClick={() => set(true)}>
          Create note type
        </Btn>
      </Head>
      <Problem error={types.error} retry={types.refetch} />
      {types.isPending ? (
        <Loading />
      ) : (
        <div className="paper pad table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Fields</th>
                <th>Templates</th>
                <th>Card layout</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {types.data?.noteTypes?.map((t) => (
                <tr key={t.noteTypeId}>
                  <td>
                    <strong>{t.name}</strong>
                    <small>{t.isBuiltIn ? 'Built-in' : 'Custom'}</small>
                  </td>
                  <td>{t.fields?.length}</td>
                  <td>{t.templates?.length}</td>
                  <td>
                    <Link to={'/note-types/' + t.noteTypeId}>Manage fields & templates →</Link>
                  </td>
                  <td>
                    <Link to={'/notes/new?type=' + t.noteTypeId}>Add note</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && (
        <Modal title="Create note type" onClose={() => set(false)}>
          <form
            className="stack"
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
            <Label label="Name">
              <input required maxLength={80} value={name} onChange={(e) => rename(e.target.value)} />
            </Label>
            <Label label="Start from">
              <select value={cloneFromNoteTypeId} onChange={(e) => clone(e.target.value)}>
                <option value="">Blank template</option>
                {types.data?.noteTypes?.map((t) => (
                  <option key={t.noteTypeId} value={t.noteTypeId}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Label>
            <Toggle label="Create reverse card" value={reverse} onChange={flip} />
            <Problem error={a.error} />
            <Btn type="submit" disabled={a.busy || !name.trim()}>
              Create note type
            </Btn>
          </form>
        </Modal>
      )}
    </>
  )
}
