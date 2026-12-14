import { useState } from 'react'
import { Copy, Sparkles } from 'lucide-react'
import { api } from '../../api/client'
import { Btn, Label, Problem, useAction } from '../../design-system'
import { FilePicker } from '../../design-system/controls'
import { fetchGeminiImage, imageFile } from './geminiImage'

const defaultStyle =
  'Flat textbook illustration, soft rounded shapes, warm cream background, navy, muted green and burnt orange. Center the main subject with generous margins.'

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
  onImport: (file: File) => void
  disabled: boolean
}) {
  const [term, setTerm] = useState(word.trim())
  const [sense, setSense] = useState(meaning.trim())
  const [usage, setUsage] = useState(example.trim())
  const [style, setStyle] = useState(defaultStyle)
  const [prompt, setPrompt] = useState('')
  const [link, setLink] = useState('')
  const [status, setStatus] = useState('')
  const a = useAction()
  const busy = disabled || a.busy
  const count = (value: string) => Array.from(value.trim()).length
  const valid =
    count(term) > 0 &&
    count(term) <= 160 &&
    count(sense) <= 300 &&
    count(usage) <= 500 &&
    !!(sense.trim() || usage.trim())
  function change(set: (v: string) => void, value: string) {
    set(value)
    setPrompt('')
    setStatus('')
    a.setError('')
  }
  function build(scene?: string) {
    return [
      'Create exactly one square (1:1) illustration for a Flash Go language flashcard.',
      'Word: ' + term.trim(),
      ...(sense.trim() ? ['Intended meaning: ' + sense.trim()] : []),
      ...(usage.trim() ? ['Example sentence: ' + usage.trim()] : []),
      ...(scene ? ['Suggested scene: ' + scene] : []),
      'Show only the intended sense, with one recognizable subject and minimal background. No words, labels or frame.',
      'Visual style: ' + (style.trim() || defaultStyle),
      'If a reference image is attached, match its palette and composition, not its subjects or scene.',
    ].join('\n')
  }
  async function showFile(source: Blob) {
    const file = imageFile(source)
    const bitmap = await createImageBitmap(file).catch(() => {
      throw Error('This file could not be decoded as an image.')
    })
    bitmap.close()
    onImport(file)
    setStatus('Image ready. Review the crop and choose Use image to attach it.')
  }
  return (
    <details className="gemini-image-tools">
      <summary>Gemini image workflow</summary>
      <div className="stack">
        <p>Draft text with Gemini or use the local template. Create the image yourself on Gemini web.</p>
        <Label label="Image word">
          <input
            maxLength={160}
            value={term}
            disabled={busy}
            onChange={(e) => change(setTerm, e.target.value)}
          />
        </Label>
        <Label label="Intended meaning">
          <input
            maxLength={300}
            value={sense}
            disabled={busy}
            onChange={(e) => change(setSense, e.target.value)}
          />
        </Label>
        <Label label="Example sentence">
          <input
            maxLength={500}
            value={usage}
            disabled={busy}
            onChange={(e) => change(setUsage, e.target.value)}
          />
        </Label>
        <Label label="Illustration style">
          <textarea
            rows={2}
            maxLength={500}
            value={style}
            disabled={busy}
            onChange={(e) => change(setStyle, e.target.value)}
          />
        </Label>
        <div className="row wrap">
          <Btn
            icon={Sparkles}
            disabled={busy || !valid}
            pending={a.active === 'draft'}
            onClick={() =>
              void a.run(async () => {
                setStatus('')
                const result = await api<{ scene: string; providerUsed: 'demo' | 'gemini_byok' }>(
                  '/ai/image-prompt',
                  'POST',
                  { word: term.trim(), meaning: sense.trim(), example: usage.trim() },
                )
                setPrompt(build(result.scene))
                setStatus(
                  result.providerUsed === 'demo'
                    ? 'Demo prompt: no Gemini request was sent.'
                    : 'Prompt drafted with Gemini. Review it before copying.',
                )
              }, 'draft')
            }
          >
            Draft with Gemini
          </Btn>
          <Btn
            disabled={busy || !valid}
            onClick={() => {
              a.setError('')
              setPrompt(build())
              setStatus('Prompt drafted locally. No API call.')
            }}
          >
            Use local template
          </Btn>
        </div>
        {prompt && (
          <>
            <Label label="Prompt for Gemini">
              <textarea
                rows={6}
                value={prompt}
                disabled={busy}
                onChange={(e) => {
                  setPrompt(e.target.value)
                  setStatus('')
                }}
              />
            </Label>
            <div className="row wrap">
              <Btn
                icon={Copy}
                disabled={busy || !prompt.trim()}
                onClick={() =>
                  void a.run(async () => {
                    try {
                      await navigator.clipboard.writeText(prompt)
                      setStatus('Prompt copied. Paste it in Gemini web.')
                    } catch {
                      throw Error(
                        'Clipboard access was unavailable. Select and copy the prompt manually.',
                      )
                    }
                  }, 'copy')
                }
              >
                Copy prompt
              </Btn>
              <a href="https://gemini.google.com/" target="_blank" rel="noopener noreferrer">
                Open Gemini web
              </a>
            </div>
          </>
        )}
        <Label label="Paste Gemini image link or image">
          <input
            type="text"
            placeholder="Direct Google image link, or paste the copied image here"
            value={link}
            disabled={busy}
            onChange={(e) => {
              setLink(e.target.value)
              setStatus('')
              a.setError('')
            }}
            onPaste={(e) => {
              const file = Array.from(e.clipboardData.files).find((f) => f.type.startsWith('image/'))
              if (file) {
                e.preventDefault()
                void a.run(() => showFile(file), 'import')
              }
            }}
          />
        </Label>
        <div className="row wrap">
          <Btn
            disabled={busy || !link.trim()}
            pending={a.active === 'import'}
            onClick={() =>
              void a.run(async () => {
                setStatus('')
                await showFile(await fetchGeminiImage(link))
                setLink('')
              }, 'import')
            }
          >
            Load image link
          </Btn>
          <FilePicker
            action="Upload Gemini image"
            aria-label="Upload Gemini image"
            accept="image/png,image/jpeg,image/webp"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void a.run(() => showFile(f), 'import')
              e.target.value = ''
            }}
          />
        </div>
        <p role="status">{status}</p>
        <Problem error={a.error} />
      </div>
    </details>
  )
}
