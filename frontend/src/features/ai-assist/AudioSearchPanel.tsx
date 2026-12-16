import { useEffect, useRef, useState } from 'react'
import {
  Check,
  Circle,
  CircleCheck,
  CirclePause,
  CirclePlay,
  Mic,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import './audio-search.css'
import { api, mediaUrl, params } from '../../api/client'
import type { Media } from '../../api/models'
import { Btn, Problem, useAction } from '../../design-system'
import { FilePicker } from '../../design-system/controls'
import { AudioPreview, AudioWave } from '../../design-system/AudioPreview'
import { accept, upload } from '../../lib/upload'
import { LocalPronunciation } from './LocalPronunciation'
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
export function AudioSearchPanel({ word, example, save, saveFile, close }: SearchProps) {
  const [lang, choose] = useState(/[\u3040-\u9fff]/u.test(word) ? 'ja' : 'en'),
    [scope, set] = useState('word'),
    [q, input] = useState(word),
    [list, fill] = useState<AudioChoice[]>([]),
    [candidate, pick] = useState<AudioChoice>(),
    [clip, recorded] = useState<File>(),
    [src, link] = useState(''),
    [recording, show] = useState(false),
    [searched, setSearched] = useState<string>(),
    [autoplay, playOnLoad] = useState(false),
    [playing, setPlaying] = useState(false),
    a = useAction()
  const recorder = useRef<MediaRecorder | null>(null),
    timer = useRef<number>(0),
    active = useRef(true),
    searchInput = useRef<HTMLInputElement>(null),
    playback = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    active.current = true
    searchInput.current?.focus()
    return () => {
      active.current = false
      clearTimeout(timer.current)
      const r = recorder.current
      if (r?.state === 'recording') r.stop()
      r?.stream.getTracks().forEach((t) => t.stop())
    }
  }, [])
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
            select(undefined)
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
    }, 'record')
  }
  function select(c: AudioChoice | undefined, play = false) {
    setPlaying(false)
    playOnLoad(play)
    pick(c)
    recorded(undefined)
  }
  function reset() {
    setSearched(undefined)
    fill([])
    setPlaying(false)
    playOnLoad(false)
    pick(undefined)
    a.setError('')
  }
  const preview = candidate ? audioURL(candidate.previewUrl) : src
  const disabled = a.busy || recording
  const accentLabel = candidate ? candidate.accent.toUpperCase() : ''
  return (
    <section
      className="audio-search"
      id="note-audio-search"
      aria-label="Find audio"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.stopPropagation()
          close()
        }
      }}
    >
      <header className="row spread">
        <h2>Find audio</h2>
        <button className="circle" type="button" aria-label="Close audio search" onClick={close}>
          <X size={22} />
        </button>
      </header>
      <form
        className="audio-query"
        onSubmit={(e) => {
          e.preventDefault()
          const query = q.trim().replace(/\s+/g, ' ')
          if (!query) return
          void a.run(async () => {
            reset()
            setSearched(query)
            const r = await api<{ results: AudioChoice[] }>(
              '/media/search/audio' + params({ q: query, lang, scope }),
            )
            const results = (r.results || []).filter(
              (result) =>
                result.candidateId !== 'sample-tone' &&
                Boolean(audioURL(result.previewUrl)) &&
                result.label.trim().replace(/\s+/g, ' ').toLowerCase() === query.toLowerCase(),
            )
            fill(results)
            select(results[0])
          }, 'search')
        }}
      >
        <div className="audio-input">
          <Sparkles size={19} aria-hidden="true" />
          <input
            ref={searchInput}
            aria-label="Audio search"
            value={q}
            onChange={(e) => {
              input(e.target.value)
              reset()
            }}
            disabled={disabled}
            required
          />
          <button
            type="button"
            aria-label="Clear audio search"
            disabled={disabled || !q}
            onClick={() => {
              input('')
              reset()
              searchInput.current?.focus()
            }}
          >
            <X size={16} />
          </button>
        </div>
        <select
          aria-label="Language"
          value={lang}
          disabled={disabled}
          onChange={(e) => {
            choose(e.target.value)
            reset()
          }}
        >
          <option value="en">English</option>
          <option value="ja">Japanese</option>
        </select>
        <Btn
          type="submit"
          icon={Search}
          disabled={disabled || !q.trim()}
          pending={a.active === 'search'}
        >
          Search
        </Btn>
      </form>
      <span className="assist-progress-announcement" role="status">
        {a.active === 'search'
          ? 'Searching for audio…'
          : a.active === 'attach'
            ? 'Attaching audio…'
            : a.active === 'record'
              ? 'Opening microphone…'
              : ''}
      </span>
      {!preview && a.active === 'search' && (
        <div
          className="assist-placeholder assist-audio-placeholder"
          aria-hidden="true"
          data-assist-placeholder="audio"
        >
          <span />
          <span />
        </div>
      )}
      {preview && (
        <AudioPreview
          key={candidate?.candidateId || preview}
          src={preview}
          title={candidate ? searched : clip?.name}
          label={candidate ? pronunciationLabel(candidate, lang) : 'Recording / upload'}
          ipa={candidate?.ipa}
          playButton={playback}
          onPlaying={setPlaying}
          autoPlay={autoplay}
        />
      )}
      <div className="row spread audio-scope">
        <span className="eyebrow">Pronunciations</span>
        <div role="group" aria-label="Pronunciation scope">
          {['word', 'sentence'].map((s) => (
            <button
              type="button"
              key={s}
              aria-pressed={scope === s}
              disabled={disabled}
              onClick={() => {
                if (scope === s) return
                set(s)
                input(s === 'word' ? word : example)
                reset()
              }}
            >
              {s === 'word' ? 'Word' : 'Example sentence'}
            </button>
          ))}
        </div>
      </div>
      {a.active !== 'search' && !a.error && searched !== undefined && !list.length && (
        <p role="status">No audio found for this exact text. Record or upload a clip to save it.</p>
      )}
      <div className="audio-results" aria-busy={a.active === 'search' || undefined}>
        {a.active === 'search' &&
          !list.length &&
          [0, 1].map((i) => (
            <div key={i} className="assist-placeholder assist-result-placeholder" aria-hidden="true" />
          ))}
        {list.map((c) => {
          const label = pronunciationLabel(c, lang)
          const selected = candidate?.candidateId === c.candidateId
          const PlayIcon = selected && playing ? CirclePause : CirclePlay
          const SelectIcon = selected ? CircleCheck : Circle
          return (
            <div className="audio-result" data-selected={selected} key={c.candidateId}>
              <button
                type="button"
                aria-label={(selected && playing ? 'Pause ' : 'Play ') + label}
                disabled={disabled}
                onClick={() => (selected ? playback.current?.click() : select(c, true))}
              >
                <PlayIcon size={26} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="audio-choice"
                aria-label={'Select ' + label}
                aria-pressed={selected}
                disabled={disabled}
                onClick={() => {
                  if (!selected) select(c)
                }}
              >
                <strong>{label}</strong>
                <span className="audio-ipa">{c.ipa}</span>
                <AudioWave src={audioURL(c.previewUrl)} mini />
                <small>{c.durationMs > 0 ? (c.durationMs / 1000).toFixed(1) + ' s' : ''}</small>
                <SelectIcon size={22} aria-hidden="true" />
              </button>
            </div>
          )
        })}
      </div>
      <Problem error={a.error} />
      {searched && a.active !== 'search' && (
        <LocalPronunciation key={lang + ':' + searched} text={searched} lang={lang} />
      )}
      <footer className="audio-actions">
        <FilePicker
          action="Upload"
          aria-label="Or upload audio"
          disabled={disabled}
          filename={clip?.name.startsWith('recording.') ? undefined : clip?.name}
          accept={accept.audio}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) {
              select(undefined)
              recorded(f)
            }
            e.target.value = ''
          }}
        />
        <Btn tone="plain" icon={Mic} disabled={a.busy} pending={a.active === 'record'} onClick={record}>
          {recording ? 'Stop recording' : 'Record'}
        </Btn>
        <Btn
          icon={Check}
          disabled={disabled || !preview}
          pending={a.active === 'attach'}
          onClick={() =>
            a.run(async () => {
              if (saveFile) {
                if (clip) return saveFile(clip)
                const r = await fetch(preview, {
                  credentials: 'omit',
                  redirect: 'error',
                  signal: AbortSignal.timeout(15000),
                })
                if (!r.ok) throw Error('Cannot read this pronunciation. Upload the clip instead.')
                const audio = await r.blob()
                if (active.current)
                  saveFile(new File([audio], 'pronunciation.mp3', { type: audio.type }))
                return
              }
              const m = clip
                ? await upload(
                    'audio',
                    clip,
                    clip.name.startsWith('recording.') ? 'mic_record' : 'upload',
                  )
                : candidate &&
                  (await api<Media>('/media/search/audio/import', 'POST', {
                    sourceUrl: candidate.previewUrl,
                    filename: 'pronunciation.mp3',
                    accent: candidate.accent,
                    ipa: candidate.ipa,
                  }))
              if (m && active.current) save(m)
            }, 'attach')
          }
        >
          {candidate && ['US', 'UK', 'JP'].includes(accentLabel)
            ? 'Use ' + accentLabel + ' audio'
            : 'Use audio'}
        </Btn>
      </footer>
    </section>
  )
}

function pronunciationLabel(c: AudioChoice, lang: string) {
  const accent = c.accent.toLowerCase()
  if (lang === 'en' && ['us', 'uk'].includes(accent)) return accent.toUpperCase() + ' English'
  if (lang === 'ja') return 'Japanese'
  if (lang === 'en' && /-au\.mp3(?:$|[?#])/i.test(c.previewUrl)) return 'Australian English'
  return c.label
}
