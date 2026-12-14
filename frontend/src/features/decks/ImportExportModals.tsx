import { useState, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download as Save, Upload, ArrowLeft, ArrowRight, CircleCheck, CircleAlert } from 'lucide-react'
import { api, mediaUrl, refresh, useDecks, useTypes } from '../../api/client'
import type { Deck, Download, ImportPreview } from '../../api/models'
import { Btn, Label, Modal, Problem, Toggle, useAction } from '../../design-system'
import { FilePicker } from '../../design-system/controls'
import './Decks.css'

// File metadata only. Newlines inside quoted cells are not new records;
// the API still owns delimiter detection, validation and parsing.
function dataRows(content: string) {
  let quoted = false,
    rows = 0,
    start = 0
  for (let i = 0; i < content.length; i++) {
    const c = content[i]
    if (c === '"') quoted = !quoted
    if (!quoted && (c === '\n' || c === '\r')) {
      if (i > start) rows++
      start = i + 1
    }
  }
  if (start < content.length) rows++
  return quoted ? undefined : Math.max(rows - 1, 0)
}
const quantity = (n: number, unit: string) => n + ' ' + unit + (n === 1 ? '' : 's')

type Result = {
  addedNotes: number
  addedCards: number
  skippedDuplicates?: string[]
  skippedInvalidRows: number
}
export function download(asset: Download) {
  let href = mediaUrl(asset.downloadUrl)
  const local = /^data:(text\/csv|application\/zip);base64,([A-Za-z0-9+/]+=*)$/.exec(asset.downloadUrl)
  if (local) {
    const bytes = Uint8Array.from(atob(local[2]), (c) => c.charCodeAt(0))
    href = URL.createObjectURL(new Blob([bytes], { type: local[1] }))
    setTimeout(() => URL.revokeObjectURL(href), 60000)
  }
  if (!href) throw Error('The download link is invalid.')
  const a = document.createElement('a')
  a.href = href
  a.download = asset.filename
  a.rel = 'noopener noreferrer'
  a.target = '_blank'
  a.click()
}
export function ImportExportModals({
  deck,
  mode,
  onClose,
}: {
  deck?: Deck
  mode: 'import' | 'export'
  onClose: () => void
}) {
  const decks = useDecks(),
    types = useTypes(),
    a = useAction(),
    nav = useNavigate()
  const [selected, choose] = useState(deck?.deckId || ''),
    [type, set] = useState(''),
    [file, setFile] = useState<File>(),
    [rowCount, countRows] = useState<number>(),
    [delimiter, delim] = useState('auto'),
    [media, setMedia] = useState(true)
  const [preview, show] = useState<ImportPreview>(),
    [mapping, map] = useState<Record<string, string>>({}),
    [result, done] = useState<Result>(),
    [errors, alert] = useState(false)
  const currentFile = useRef<File | undefined>(undefined)
  const pending = useRef<{ body: string; key: string } | null>(null)
  const [newName, setName] = useState('')
  const list = decks.data?.decks || [],
    deckId = selected || list[0]?.deckId
  const t =
    types.data?.noteTypes?.find(
      (x) => x.noteTypeId === (type || list.find((d) => d.deckId === deckId)?.defaultNoteTypeId),
    ) || types.data?.noteTypes?.[0]
  const process = (step: 'preview' | 'check' | 'skip') =>
    a.run(async () => {
      if (!file || !t) throw Error('Choose a file and a note type.')
      if (file.size > 5 * 1024 * 1024) throw Error('Split your file into smaller files under 5 MB.')
      let id = deckId
      if (!id && newName.trim()) {
        const created = await api<Deck>('/decks', 'POST', {
          name: newName.trim(),
          defaultNoteTypeId: t.noteTypeId,
          fsrsPresetId: 'everyday',
        })
        id = created.deckId
        choose(id)
        void refresh()
      }
      if (!id) throw Error('Create a deck first.')
      let content: string
      try {
        content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      } catch {
        throw Error('Choose a readable CSV or TSV encoded as UTF-8.')
      }
      const payload = {
        deckId: id,
        noteTypeId: t.noteTypeId,
        delimiter,
        content,
        ...(step !== 'preview' && { columnMapping: mapping }),
      }
      if (step !== 'skip') {
        const p = await api<ImportPreview>('/imports/preview', 'POST', {
          ...payload,
          filename: file.name,
        })
        show(p)
        if (step === 'preview') {
          map(p.suggestedMapping || {})
          return
        }
        if (p.invalidRows?.length) {
          alert(true)
          return
        }
      }
      const commit = { ...payload, skipInvalidRows: step === 'skip', skipDuplicates: true }
      const body = JSON.stringify(commit)
      if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() }
      const result = await api<Result>('/imports/commit', 'POST', commit, undefined, pending.current.key)
      done(result)
      void refresh()
    }, step)
  const destination = deck?.name || list.find((d) => d.deckId === deckId)?.name || newName || 'Your deck'
  const changeFile = () => {
    currentFile.current = undefined
    pending.current = null
    setFile(undefined)
    countRows(undefined)
    map({})
    alert(false)
    show(undefined)
    a.setError('')
  }
  if (mode === 'export' && deck)
    return (
      <Modal title="Export deck" onClose={onClose}>
        <div className="stack deck-dialog deck-export">
          <p>
            {deck.name} · {quantity(deck.noteCount, 'note')}
          </p>
          <Label label="Format">
            <input readOnly value="CSV · UTF-8" />
          </Label>
          <Toggle label="Include media in a ZIP file" value={media} onChange={setMedia} />
          <small>
            {media
              ? 'Includes images, audio and a CSV of your note fields.'
              : 'Includes your note fields in a CSV file without images or audio.'}
          </small>
          <Problem error={a.error} />
          <div className="dialog-actions row">
            <Btn
              pending={a.busy}
              icon={Save}
              onClick={() =>
                a.run(async () =>
                  download(
                    await api<Download>('/decks/' + deck.deckId + '/export', 'POST', {
                      format: 'csv_utf8',
                      includeMedia: media,
                    }),
                  ),
                )
              }
            >
              Download {media ? 'ZIP' : 'CSV'}
            </Btn>
          </div>
        </div>
      </Modal>
    )
  if (result)
    return (
      <Modal title={quantity(result.addedNotes, 'note') + ' added'} onClose={onClose}>
        <div className="stack deck-dialog deck-result">
          <p>
            {destination} · {quantity(result.addedCards, 'card')} added to your deck.
          </p>
          <div className="scroll-list">
            {!!result.skippedDuplicates?.length && (
              <div className="deck-action row spread">
                <span>
                  <strong>{quantity(result.skippedDuplicates.length, 'duplicate')} skipped</strong>
                  <small>Skipped: {result.skippedDuplicates.join(', ')}</small>
                </span>
                <CircleCheck size={20} />
              </div>
            )}
            {!!result.skippedInvalidRows && (
              <div className="deck-action row spread">
                <strong>{quantity(result.skippedInvalidRows, 'invalid row')} skipped</strong>
                <CircleAlert size={20} />
              </div>
            )}
            {!result.skippedInvalidRows && !result.skippedDuplicates?.length && (
              <div className="deck-action row spread">
                <strong>All rows imported.</strong>
                <CircleCheck size={20} />
              </div>
            )}
          </div>
          <div className="dialog-actions row">
            <Btn
              onClick={() => {
                onClose()
                nav('/decks/' + deckId)
              }}
            >
              View deck
            </Btn>
          </div>
        </div>
      </Modal>
    )
  const invalid = preview?.invalidRows || [],
    n = new Set(invalid.map((r) => r.rowNumber)).size
  return (
    <Modal
      title={errors ? 'Check your file' : preview ? 'Map columns' : 'Import notes'}
      onClose={onClose}
    >
      {!preview ? (
        <div className="deck-dialog deck-import stack">
          <p>Use a CSV or TSV file with one note per row.</p>
          <FilePicker
            kind="import"
            aria-label="CSV or TSV with column headings"
            action="Choose a CSV or TSV file"
            filename={file?.name}
            disabled={a.busy}
            fileDetails={rowCount != null ? quantity(rowCount, 'row') : undefined}
            accept=".csv,.tsv,text/csv,text/tab-separated-values"
            onChange={(e) => {
              const next = e.target.files?.[0]
              changeFile()
              currentFile.current = next
              setFile(next)
              if (next && next.size <= 5 * 1024 * 1024) {
                void next.text().then(
                  (content) => {
                    if (currentFile.current === next) countRows(dataRows(content))
                  },
                  () => {},
                ) // A read error is surfaced on Map columns.
              }
            }}
          />
          {deck ? (
            <Label label="Destination">
              <input readOnly value={deck.name} />
            </Label>
          ) : list.length ? (
            <Label label="Destination">
              <select value={deckId} disabled={a.busy} onChange={(e) => choose(e.target.value)}>
                {list.map((d) => (
                  <option key={d.deckId} value={d.deckId}>
                    {d.name}
                  </option>
                ))}
              </select>
            </Label>
          ) : (
            <Label label="New deck name">
              <input
                maxLength={100}
                value={newName}
                disabled={a.busy}
                onChange={(e) => setName(e.target.value)}
              />
            </Label>
          )}
          <Label label="Note type">
            <select
              aria-label="Note type"
              value={t?.noteTypeId || ''}
              disabled={a.busy}
              onChange={(e) => set(e.target.value)}
            >
              {types.data?.noteTypes?.map((t) => (
                <option key={t.noteTypeId} value={t.noteTypeId}>
                  {t.name}
                </option>
              ))}
            </select>
          </Label>
          <div className="row wrap dialog-actions">
            <select
              aria-label="Delimiter"
              disabled={a.busy}
              value={delimiter}
              onChange={(e) => delim(e.target.value)}
            >
              <option value="auto">Delimiter: Auto</option>
              <option value="comma">Delimiter: Comma</option>
              <option value="tab">Delimiter: Tab</option>
            </select>
            <Btn
              disabled={a.busy || !file || !t || (!deckId && !newName.trim())}
              pending={a.active === 'preview'}
              onClick={() => process('preview')}
            >
              Map columns
            </Btn>
          </div>
        </div>
      ) : errors ? (
        <div className="stack deck-dialog deck-errors">
          <p>
            {quantity(n, 'row')} {n === 1 ? 'has' : 'have'} missing or invalid data.
          </p>
          <div className="scroll-list">
            {invalid.map((r, i) => (
              <div className="deck-action row spread" key={i}>
                <span>
                  <strong>
                    Row {r.rowNumber} · {r.missingField} is missing or invalid
                  </strong>
                  <small>{r.rowSnippet}</small>
                </span>
                <CircleAlert size={20} />
              </div>
            ))}
          </div>
          <button className="back-to-map" disabled={a.busy} onClick={() => alert(false)}>
            Back to mapping
          </button>
          <div className="row wrap dialog-actions">
            <Btn tone="plain" disabled={a.busy} onClick={changeFile} icon={Upload}>
              Choose new file
            </Btn>
            <Btn pending={a.active === 'skip'} disabled={a.busy} onClick={() => process('skip')}>
              Skip {quantity(n, 'row')}
            </Btn>
          </div>
        </div>
      ) : (
        <div className="stack deck-dialog deck-mapping">
          <p>
            {file?.name} / {destination} / {t?.name}
          </p>
          <div className="column-map eyebrow">
            <span>File column</span>
            <span>Note field</span>
          </div>
          {preview.headers?.map((h) => (
            <div className="column-map" key={h}>
              <div className="grow">
                <strong>{h}</strong>
                <small title={preview.sampleRows?.[0]?.[h]}>{preview.sampleRows?.[0]?.[h]}</small>
              </div>
              <ArrowRight size={20} />
              <select
                aria-label={'Map ' + h}
                disabled={a.busy}
                value={mapping[h] || ''}
                onChange={(e) => map({ ...mapping, [h]: e.target.value })}
              >
                <option value="">Skip column</option>
                <option value="tags">Tags</option>
                {t?.fields.map((f) => (
                  <option key={f.fieldId} value={f.fieldId}>
                    {f.name}
                    {f.required ? ' *' : ''}
                  </option>
                ))}
              </select>
            </div>
          ))}
          <p className="row map-status">
            {n ? <CircleAlert size={20} /> : <CircleCheck size={20} />}
            <span>
              {quantity(preview.newNoteCount || 0, 'new note')}.
              {!!preview.duplicateCount &&
                ' Skip ' + quantity(preview.duplicateCount, 'duplicate') + '.'}
              {!!n && ' Check ' + quantity(n, 'invalid row') + '.'}
            </span>
          </p>
          <div className="row wrap dialog-actions">
            <Btn tone="plain" icon={ArrowLeft} disabled={a.busy} onClick={changeFile}>
              Change file
            </Btn>
            <Btn
              pending={a.active === 'check'}
              disabled={a.busy}
              icon={Save}
              onClick={() => process('check')}
            >
              Import notes
            </Btn>
          </div>
        </div>
      )}
      <Problem error={a.error || types.error || decks.error} />
    </Modal>
  )
}
