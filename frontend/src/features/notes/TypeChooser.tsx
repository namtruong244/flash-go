import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowLeftRight,
  ArrowUpRight,
  Blocks,
  Braces,
  Camera,
  FileText,
  Keyboard,
  Plus,
  Scan,
} from 'lucide-react'
import { art, Btn, Head, Modal } from '../../design-system'
import type { NoteType } from '../../api/models'
import './notes.css'

const kinds = {
  basic: [FileText, 9, 'One question, one answer.'],
  basic_reversed: [ArrowLeftRight, 11, 'Word and meaning in both directions.'],
  type_answer: [Keyboard, 10, 'Listen and check your spelling.'],
  cloze: [Braces, 8, 'Hide words in a passage.'],
  image_occlusion: [Scan, 1, 'Cover labels on a photo.'],
  kanji_builder: [Blocks, 12, 'Assemble a word from a tray of kanji.'],
  basic_optional_reversed: [ArrowLeftRight, 11, 'Choose which notes to study in reverse.'],
  photo_recall: [Camera, 14, 'Recall the answer from a photo.'],
  custom: [Blocks, 19, 'Study with a custom card layout.'],
} as const

export function typeInfo(t: NoteType) {
  const kind = t.kind === 'custom' && t.templates.length === 2 ? 'basic_reversed' : t.kind
  return Object.hasOwn(kinds, kind) ? kinds[kind as keyof typeof kinds] : kinds.custom
}

// Keep all built-ins and user-defined types available, not just the six
// examples on the Pencil sheet. The first spread mirrors its reading order.
export function orderedTypes(types: NoteType[]) {
  const rank = (t: NoteType) => {
    const i = Object.keys(kinds).indexOf(t.kind)
    if (t.kind === 'custom') return 1
    if (t.kind === 'basic_reversed' && types.some((v) => v.kind === 'custom')) return 6
    return i < 0 ? 9 : i
  }
  return [...types].sort((a, b) => rank(a) - rank(b))
}

export function TypeChooser({
  types,
  deckName,
  choose,
  close,
  dirty = false,
  current,
}: {
  types: NoteType[]
  deckName: string
  choose: (t: NoteType) => void
  close?: () => void
  dirty?: boolean
  current?: string
}) {
  const nav = useNavigate()
  const [pending, setPending] = useState<NoteType | 'create'>()
  function proceed(t: NoteType | 'create') {
    if (t === 'create') nav('/note-types?create=1')
    else choose(t)
  }
  function request(t: NoteType | 'create') {
    if (dirty && (t === 'create' || t.noteTypeId !== current)) setPending(t)
    else proceed(t)
  }
  const content = (
    <div className="type-chooser">
      <Head title="Choose a note type" label={'Add note   /   ' + deckName}>
        <Btn icon={Plus} onClick={() => request('create')}>
          New note type
        </Btn>
      </Head>
      <div className="type-grid">
        {orderedTypes(types).map((t) => {
          const [Icon, photo, description] = typeInfo(t)
          return (
            <button
              type="button"
              key={t.noteTypeId}
              className="paper type-card"
              aria-label={t.name}
              aria-current={t.noteTypeId === current ? 'true' : undefined}
              onClick={() => request(t)}
            >
              <img src={art(photo)} alt="" />
              <span>
                <span className="row spread">
                  <Icon size={21} />
                  <ArrowUpRight size={20} />
                </span>
                <strong>{t.name}</strong>
                <span className="muted">
                  {t.kind === 'custom'
                    ? t.fields.length + ' fields · ' + t.templates.length + ' templates'
                    : description}
                </span>
              </span>
            </button>
          )
        })}
      </div>
      {pending && (
        <DiscardDraft onClose={() => setPending(undefined)} discard={() => proceed(pending)} />
      )}
    </div>
  )
  return close ? (
    <Modal title="Choose a note type" onClose={close}>
      {content}
    </Modal>
  ) : (
    content
  )
}

export function DiscardDraft({ onClose, discard }: { onClose: () => void; discard: () => void }) {
  return (
    <Modal title="Discard this draft?" onClose={onClose}>
      <p>Unsaved changes to this note and its layout will be lost.</p>
      <div className="row spread wrap">
        <Btn icon={null} tone="plain" onClick={onClose}>
          Keep editing
        </Btn>
        <Btn tone="danger" onClick={discard}>
          Discard changes
        </Btn>
      </div>
    </Modal>
  )
}
