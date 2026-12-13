import { useEffect, useRef, useState } from 'react'
import { Mic, Pause, Play } from 'lucide-react'
import { api, mediaUrl, params } from '../../api/client'
import type { Media } from '../../api/models'
import { Btn, Label, Modal, Problem, Toggle, useAction } from '../../design-system'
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
function Waveform({ src }: { src: string }) {
  const player = useRef<HTMLAudioElement>(null),
    [peaks, set] = useState<number[]>([]),
    [loop, repeat] = useState(false),
    [slow, slower] = useState(false),
    [playing, play] = useState(false),
    [time, seek] = useState(0),
    [problem, error] = useState('')
  useEffect(() => {
    const ctrl = new AbortController()
    let ac: AudioContext | undefined
    async function decode() {
      const res = await fetch(src, { signal: ctrl.signal })
      if (!res.ok) return
      const buf = await res.arrayBuffer()
      if (ctrl.signal.aborted || buf.byteLength > 5242880) return
      ac = new AudioContext()
      const audio = await ac.decodeAudioData(buf)
      const samples = audio.getChannelData(0),
        size = Math.ceil(samples.length / 92)
      const p = Array.from({ length: 92 }, (_, i) => {
        let n = 0
        for (let j = i * size; j < Math.min((i + 1) * size, samples.length); j++)
          n = Math.max(n, Math.abs(samples[j]))
        return n
      })
      if (!ctrl.signal.aborted) set(p)
    }
    void decode().catch(() => {
      /* Source may forbid CORS; native playback is still available. */
    })
    return () => {
      ctrl.abort()
      void ac?.close()
    }
  }, [src])
  return (
    <div className="stack">
      <audio
        ref={player}
        loop={loop}
        src={src}
        onTimeUpdate={(e) => seek(e.currentTarget.currentTime / (e.currentTarget.duration || 1))}
        onPlay={() => play(true)}
        onPause={() => play(false)}
      />
      <div className="wave" aria-label="Audio waveform">
        {peaks.map((p, i) => (
          <i
            key={i}
            style={{
              height: Math.max(3, p * 54),
              background: i < time * peaks.length ? 'var(--ink)' : '#92b092',
            }}
          />
        ))}
      </div>
      <input
        type="range"
        min={0}
        max={1}
        step={0.001}
        aria-label="Seek audio"
        value={time}
        onChange={(e) => {
          const p = player.current!
          if (Number.isFinite(p.duration)) p.currentTime = +e.target.value * p.duration
        }}
      />
      <div className="row spread">
        <Btn
          className="compact"
          icon={playing ? Pause : Play}
          onClick={() => {
            if (playing) player.current?.pause()
            else void player.current?.play().catch(() => error('This preview is unavailable.'))
          }}
        >
          {playing ? 'Pause' : 'Play'}
        </Btn>
        <Toggle label="Loop" value={loop} onChange={repeat} />
        <Toggle
          label="0.75×"
          value={slow}
          onChange={(v) => {
            slower(v)
            player.current!.playbackRate = v ? 0.75 : 1
          }}
        />
      </div>
      <Problem error={problem} />
    </div>
  )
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
      <div className="row">
        <select aria-label="Language" value={lang} onChange={(e) => choose(e.target.value)}>
          <option value="en">English</option>
          <option value="ja">Japanese</option>
        </select>
        {['word', 'sentence'].map((s) => (
          <button
            type="button"
            key={s}
            className={'btn compact ' + (scope === s ? 'ink' : 'plain')}
            onClick={() => {
              set(s)
              input(s === 'word' ? word : example)
            }}
          >
            {s === 'word' ? 'Word' : 'Example'}
          </button>
        ))}
      </div>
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
        <input
          aria-label="Audio search"
          className="grow"
          value={q}
          onChange={(e) => input(e.target.value)}
          required
        />
        <Btn type="submit" disabled={a.busy}>
          Search
        </Btn>
      </form>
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
      {preview && <Waveform key={preview.slice(-64)} src={preview} />}
      <Btn tone="plain" icon={Mic} disabled={a.busy} onClick={record}>
        {recording ? 'Stop recording' : 'Record with microphone'}
      </Btn>
      <Label label="Or upload audio">
        <input
          type="file"
          accept={accept.audio}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) {
              pick(undefined)
              recorded(f)
            }
          }}
        />
      </Label>
      <Problem error={a.error} />
      <Btn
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
    </Modal>
  )
}
