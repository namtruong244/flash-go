import { useEffect, useRef, useState } from 'react'
import { Mic, Search, Check } from 'lucide-react'
import './assist.css'
import { api, mediaUrl, params } from '../../api/client'
import type { Media } from '../../api/models'
import { Btn, Modal, Problem, useAction } from '../../design-system'
import { FilePicker } from '../../design-system/controls'
import { AudioPreview } from '../../design-system/AudioPreview'
import { accept, upload } from '../../lib/upload'
import type { SearchProps } from './ImageSearchPanel'
type AudioChoice = {
  candidateId: string
  label: string
  accent: string
  ipa: string
  previewUrl: string
  durationMs: number
}
function audioURL(url: string) {
  return /^data:audio\/mpeg;base64,[a-zA-Z0-9+/]+=*$/.test(url) ? url : mediaUrl(url)
}
export function AudioSearchPanel({ word, example, save, close }: SearchProps) {
  const [lang, choose] = useState(/[\u3040-\u9fff]/u.test(word) ? 'ja' : 'en'),
    [scope, set] = useState('word'),
    [q, input] = useState(word),
    [list, fill] = useState<AudioChoice[]>([]),
    [candidate, pick] = useState<AudioChoice>(),
    [clip, recorded] = useState<File>(),
    [src, link] = useState(''),
    [recording, show] = useState(false),
    [searched, mark] = useState(false),
    a = useAction()
  const recorder = useRef<MediaRecorder | null>(null),
    timer = useRef<number>(0),
    active = useRef(true)
  useEffect(
    () => () => {
      active.current = false
      clearTimeout(timer.current)
      const r = recorder.current
      if (r?.state === 'recording') r.stop()
      r?.stream.getTracks().forEach((t) => t.stop())
    },
    [],
  )
  useEffect(() => {
    if (clip) {
      const u = URL.createObjectURL(clip)
      link(u)
      return () => URL.revokeObjectURL(u)
    }
    link('')
  }, [clip])
  function record() {
    if (recording) {
      recorder.current?.stop()
      return
    }
    void a.run(async () => {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
        throw Error('Microphone recording requires a supported browser and HTTPS.')
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!active.current) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      try {
        const recorderType = ['audio/webm', 'audio/mp4', 'audio/ogg'].find((t) =>
          MediaRecorder.isTypeSupported(t),
        )
        if (!recorderType) throw Error('No supported recording format.')
        const r = new MediaRecorder(stream, { mimeType: recorderType })
        recorder.current = r
        const chunks: Blob[] = []
        r.ondataavailable = (e) => chunks.push(e.data)
        r.onstop = () => {
          stream.getTracks().forEach((t) => t.stop())
          clearTimeout(timer.current)
          if (active.current) {
            show(false)
            pick(undefined)
            recorded(new File(chunks, 'recording.' + recorderType.split('/')[1], { type: recorderType }))
          }
        }
        r.start()
        show(true)
        timer.current = window.setTimeout(() => {
          if (r.state === 'recording') r.stop()
        }, 60000)
      } catch (e) {
        stream.getTracks().forEach((t) => t.stop())
        throw e
      }
    })
  }
  const preview = candidate ? audioURL(candidate.previewUrl) : src
  return (
    <Modal title="Find audio" onClose={close}>
      <div className="stack assist audio-assist">
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            void a.run(async () => {
              const r = await api<{ results: AudioChoice[] }>(
                '/media/search/audio' + params({ q, lang, scope }),
              )
              fill(r.results || [])
              pick(r.results?.[0])
              recorded(undefined)
              mark(true)
            })
          }}
        >
          <div className="grow icon-input">
            <input
              aria-label="Audio search"
              type="search"
              className="grow"
              value={q}
              onChange={(e) => input(e.target.value)}
              required
            />
            <Search />
          </div>
          <select aria-label="Language" value={lang} onChange={(e) => choose(e.target.value)}>
            <option value="en">English</option>
            <option value="ja">Japanese</option>
          </select>
          <Btn type="submit" icon={Search} disabled={a.busy || recording}>
            Search
          </Btn>
        </form>
        {preview && (
          <div className="wave-panel">
            <div className="stack">
              <span className="eyebrow">{candidate?.label || 'Recording'}</span>
              <strong>{q}</strong>
              <span>{candidate?.ipa}</span>
            </div>
            <AudioPreview src={preview} />
          </div>
        )}
        <div className="row wrap">
          <span className="eyebrow grow">Pronunciations</span>
          {['word', 'sentence'].map((s) => (
            <button
              type="button"
              key={s}
              className={'btn compact ' + (scope === s ? 'ink' : 'plain')}
              onClick={() => {
                set(s)
                input(s === 'word' ? word : example)
                fill([])
                pick(undefined)
                mark(false)
              }}
            >
              {s === 'word' ? 'Word' : 'Example'}
            </button>
          ))}
        </div>
        {searched && !list.length && <p>No audio found. Try recording or uploading a clip.</p>}
        {list.map((c) => (
          <button
            type="button"
            className={'row spread choice'}
            aria-pressed={candidate === c}
            key={c.candidateId}
            onClick={() => {
              pick(c)
              recorded(undefined)
            }}
          >
            {c.accent.toUpperCase()} · {c.label}
            <small>
              {c.ipa}
              {c.durationMs > 0 ? ' · ' + (c.durationMs / 1000).toFixed(1) + 's' : ''}
            </small>
          </button>
        ))}

        <Problem error={a.error} />
        <div className="row wrap assist-actions">
          <Btn tone="plain" icon={Mic} disabled={a.busy} onClick={record}>
            {recording ? 'Stop recording' : 'Record with microphone'}
          </Btn>

          <FilePicker
            action="Upload audio"
            aria-label="Or upload audio"
            disabled={recording || a.busy}
            filename={clip?.name.startsWith('recording.') ? undefined : clip?.name}
            accept={accept.audio}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) {
                pick(undefined)
                recorded(f)
              }
            }}
          />

          <Btn
            icon={Check}
            disabled={a.busy || recording || !preview}
            onClick={() =>
              a.run(async () => {
                if (clip)
                  save(
                    await upload(
                      'audio',
                      clip,
                      clip.name.startsWith('recording.') ? 'mic_record' : 'upload',
                    ),
                  )
                else if (candidate)
                  save(
                    await api<Media>('/media/search/audio/import', 'POST', {
                      sourceUrl: candidate.previewUrl,
                      filename: 'pronunciation.mp3',
                      accent: candidate.accent,
                      ipa: candidate.ipa,
                    }),
                  )
              })
            }
          >
            Use audio
          </Btn>
        </div>
      </div>
    </Modal>
  )
}
