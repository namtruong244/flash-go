import { useRef, useState } from 'react'
import { Copy } from 'lucide-react'
import { api, APIError } from '../../api/client'
import { Btn, Label, Problem, useAction } from '../../design-system'
import { FilePicker } from '../../design-system/controls'
import { fetchGeminiImage, imageFile } from './geminiImage'

const style =
  'Flat textbook illustration, softly rounded shapes, warm cream background, navy, muted green and burnt orange. Center the subject with generous margins.'

// Limit only the external text request. The local template still uses all note context.
const shorten = (value: string, limit: number) => Array.from(value.trim()).slice(0, limit).join('')

export function GeminiImageTools({
  word,
  meaning,
  example,
  onImport,
  disabled,
}: {
  word: string
  meaning: string
  example: string
  onImport: (file: File, dimensions: { width: number; height: number }) => void
  disabled: boolean
}) {
  const [manualPrompt, showManual] = useState('')
  const [status, setStatus] = useState('')
  const cached = useRef<{ key: string; text: string; source: string; expiresAt: number }>(null)
  const a = useAction()
  const busy = disabled || a.busy
  const term = word.trim() || meaning.trim() || example.trim()
  const input = {
    word: shorten(term, 160),
    meaning: shorten(meaning, 300),
    example: shorten(example, 500),
  }

  async function draft() {
    const key = JSON.stringify([term, meaning, example])
    if (cached.current?.key === key && cached.current.expiresAt > Date.now()) return cached.current
    let scene = ''
    let source = 'Local prompt'
    if (input.meaning || input.example) {
      try {
        const result = await api<{ scene: string; providerUsed: 'demo' | 'gemini_byok' }>(
          '/ai/image-prompt',
          'POST',
          input,
          AbortSignal.timeout(14000),
        )
        scene = result.scene
        source = result.providerUsed === 'demo' ? 'Demo prompt' : 'Gemini prompt'
      } catch (e) {
        source =
          e instanceof APIError && e.status === 429
            ? 'Gemini quota reached. Local prompt'
            : 'Gemini unavailable. Local prompt'
      }
    } else {
      source = 'No meaning or example supplied. Local prompt'
    }
    const text = [
      'Create exactly one square (1:1) image for a Flash Go vocabulary card.',
      'Word: ' + term,
      ...(meaning.trim() ? ['Intended meaning: ' + meaning.trim()] : []),
      ...(example.trim() ? ['Example sentence: ' + example.trim()] : []),
      ...(scene ? ['Suggested scene: ' + scene] : []),
      'Show the intended sense with one recognizable subject and minimal background. No text, labels or frames.',
      'Visual style: ' + style,
      'If a reference image is attached, match its palette and composition, not its subjects or scene.',
    ].join('\n')
    const result = { key, text, source, expiresAt: scene ? Infinity : Date.now() + 30000 }
    // Copying again is free. Cool down briefly after an unavailable provider.
    cached.current = result
    return result
  }

  function copy() {
    void a.run(async () => {
      setStatus('')
      showManual('')
      const result = draft()
      // Safari requires clipboard permission at gesture time. Start the
      // clipboard request before awaiting the text model.
      const clipboard = navigator.clipboard
      if (clipboard?.write && typeof ClipboardItem !== 'undefined') {
        try {
          await clipboard.write([
            new ClipboardItem({
              'text/plain': result.then((p) => new Blob([p.text], { type: 'text/plain' })),
            }),
          ])
          setStatus((await result).source + ' copied. Paste it in Gemini web.')
          return
        } catch {
          // Some browsers only support writeText; show the text if both fail.
        }
      }
      const p = await result
      try {
        await clipboard.writeText(p.text)
        setStatus(p.source + ' copied. Paste it in Gemini web.')
      } catch {
        showManual(p.text)
        setStatus(p.source + ' ready. Copy the text below manually.')
      }
    }, 'copy')
  }

  async function showFile(source: Blob) {
    const file = imageFile(source)
    const bitmap = await createImageBitmap(file).catch(() => {
      throw Error('This file could not be decoded as an image.')
    })
    const dimensions = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    onImport(file, dimensions)
    setStatus('Image ready. Adjust the crop below.')
  }

  function receiveLink(raw: string) {
    setStatus('')
    void a.run(async () => showFile(await fetchGeminiImage(raw)), 'import')
  }

  return (
    <div className="gemini-image-tools stack">
      <div className="row wrap">
        <Btn icon={Copy} disabled={busy || !term} pending={a.active === 'copy'} onClick={copy}>
          Copy prompt
        </Btn>
        <a href="https://gemini.google.com/" target="_blank" rel="noopener noreferrer">
          Open Gemini web
        </a>
      </div>
      {manualPrompt && (
        <Label label="Prompt for Gemini">
          <textarea rows={5} readOnly value={manualPrompt} onFocus={(e) => e.currentTarget.select()} />
        </Label>
      )}
      <Label label="Paste image or direct image link">
        <input
          type="text"
          placeholder="Copy image in Gemini, then paste here"
          disabled={busy}
          onPaste={(e) => {
            const file = Array.from(e.clipboardData.files).find((f) => f.type.startsWith('image/'))
            const link = e.clipboardData.getData('text/plain').trim()
            if (!file && !link) return
            e.preventDefault()
            if (file) {
              setStatus('')
              void a.run(() => showFile(file), 'import')
            } else receiveLink(link)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !e.currentTarget.value.trim()) return
            e.preventDefault()
            receiveLink(e.currentTarget.value)
            e.currentTarget.value = ''
          }}
        />
      </Label>
      <FilePicker
        action="Upload instead"
        aria-label="Upload Gemini image"
        accept="image/png,image/jpeg,image/webp"
        disabled={busy}
        pending={a.active === 'import'}
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) {
            setStatus('')
            void a.run(() => showFile(f), 'import')
          }
          e.target.value = ''
        }}
      />
      <p role="status">{status}</p>
      <Problem error={a.error} />
    </div>
  )
}
