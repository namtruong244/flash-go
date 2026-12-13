import { useState, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download as Save, Upload } from 'lucide-react'
import { api, mediaUrl, refresh, useDecks, useTypes } from '../../api/client'
import type { Deck, Download, ImportPreview } from '../../api/models'
import { Btn, Label, Modal, Problem, Toggle, useAction } from '../../design-system'
import { FilePicker } from '../../design-system/controls'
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
    [delimiter, delim] = useState('auto'),
    [media, setMedia] = useState(true)
  const [preview, show] = useState<ImportPreview>(),
    [mapping, map] = useState<Record<string, string>>({}),
    [result, done] = useState<Result>(),
    [errors, alert] = useState(false)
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
    })
  if (mode === 'export' && deck)
    return (
      <Modal title="Export deck" onClose={onClose}>
        <p>
          {deck.name} · {deck.noteCount} notes · UTF-8 CSV
        </p>
        <Toggle label="Include media in a ZIP file" value={media} onChange={setMedia} />
        <Problem error={a.error} />
        <Btn
          disabled={a.busy}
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
      </Modal>
    )
  if (result)
    return (
      <Modal title="Import complete" onClose={onClose}>
        <h3>
          {result.addedNotes} notes added · {result.addedCards} cards
        </h3>
        <p>
          {result.skippedDuplicates?.length || 0} duplicates and {result.skippedInvalidRows || 0} invalid
          rows skipped.
        </p>
        {!!result.skippedDuplicates?.length && (
          <small className="scroll-list">Skipped: {result.skippedDuplicates.join(', ')}</small>
        )}
        <Btn
          onClick={() => {
            onClose()
            nav('/decks/' + deckId)
          }}
        >
          View deck
        </Btn>
      </Modal>
    )
  const invalid = preview?.invalidRows || [],
    n = new Set(invalid.map((r) => r.rowNumber)).size
  return (
    <Modal title={errors ? 'Import error' : preview ? 'Map columns' : 'Import notes'} onClose={onClose}>
      {!preview ? (
        <>
          {!deck && list.length > 0 && (
            <Label label="Deck">
              <select value={deckId} onChange={(e) => choose(e.target.value)}>
                {list.map((d) => (
                  <option key={d.deckId} value={d.deckId}>
                    {d.name}
                  </option>
                ))}
              </select>
            </Label>
          )}
          {!deck && !list.length && (
            <Label label="New deck name">
              <input maxLength={100} value={newName} onChange={(e) => setName(e.target.value)} />
            </Label>
          )}
          <Label label="Note type">
            <select value={t?.noteTypeId || ''} onChange={(e) => set(e.target.value)}>
              {types.data?.noteTypes?.map((t) => (
                <option key={t.noteTypeId} value={t.noteTypeId}>
                  {t.name}
                </option>
              ))}
            </select>
          </Label>
          <Label label="CSV or TSV with column headings">
            <FilePicker
              kind="import"
              action="Choose a CSV or TSV file"
              filename={file?.name}
              accept=".csv,.tsv,text/csv,text/tab-separated-values"
              onChange={(e) => {
                pending.current = null
                setFile(e.target.files?.[0])
              }}
            />
          </Label>
          <Label label="Delimiter">
            <select value={delimiter} onChange={(e) => delim(e.target.value)}>
              <option value="auto">Detect automatically</option>
              <option value="comma">Comma</option>
              <option value="tab">Tab</option>
            </select>
          </Label>
          <Btn
            icon={Upload}
            disabled={a.busy || !file || !t || (!deckId && !newName.trim())}
            onClick={() => process('preview')}
          >
            Map columns
          </Btn>
        </>
      ) : errors ? (
        <>
          <p>{n} rows have missing or invalid data.</p>
          <div className="scroll-list">
            {invalid.map((r, i) => (
              <div className="line" key={i}>
                <strong>
                  Row {r.rowNumber} · {r.missingField}
                </strong>
                <small>{r.rowSnippet}</small>
              </div>
            ))}
          </div>
          <div className="row spread">
            <button onClick={() => alert(false)}>Back to mapping</button>
            <Btn disabled={a.busy} onClick={() => process('skip')}>
              Skip {n} {n === 1 ? 'row' : 'rows'}
            </Btn>
          </div>
        </>
      ) : (
        <>
          {preview.headers?.map((h) => (
            <div className="row spread" key={h}>
              <div className="grow">
                {h}
                <small>{preview.sampleRows?.[0]?.[h]}</small>
              </div>
              <select
                aria-label={'Map ' + h}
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
          <p>
            Preview: {preview.newNoteCount || 0} new notes · {preview.duplicateCount || 0} duplicates
            will be skipped.
          </p>
          <small>{preview.duplicateSamples?.join(', ')}</small>
          <div className="row spread">
            <button
              onClick={() => {
                setFile(undefined)
                pending.current = null
                map({})
                alert(false)
                show(undefined)
                a.setError('')
              }}
            >
              Change file
            </button>
            <Btn disabled={a.busy} onClick={() => process('check')}>
              Import notes
            </Btn>
          </div>
        </>
      )}
      <Problem error={a.error || types.error || decks.error} />
    </Modal>
  )
}
