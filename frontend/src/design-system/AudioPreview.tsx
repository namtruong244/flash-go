import { useEffect, useRef, useState, type CSSProperties, type Ref } from 'react'
import { Pause, Play, Repeat, Volume2, VolumeX } from 'lucide-react'
import { Problem } from './index'
import { Range } from './controls'

export function AudioWave({
  src,
  time = 0,
  mini = false,
}: {
  src: string
  time?: number
  mini?: boolean
}) {
  const [peaks, set] = useState<number[]>([])
  useEffect(() => {
    const ctrl = new AbortController()
    let ac: AudioContext | undefined
    async function decode() {
      set([])
      const res = await fetch(src, { signal: ctrl.signal })
      if (!res.ok) return
      const buf = await res.arrayBuffer()
      if (ctrl.signal.aborted || buf.byteLength > 5242880) return
      ac = new AudioContext()
      const audio = await ac.decodeAudioData(buf)
      const samples = audio.getChannelData(0)
      const count = mini ? 50 : 92
      const size = Math.ceil(samples.length / count)
      const p = Array.from({ length: count }, (_, i) => {
        let n = 0
        for (let j = i * size; j < Math.min((i + 1) * size, samples.length); j++) {
          n = Math.max(n, Math.abs(samples[j]))
        }
        return n
      })
      // Normalise the display for quiet recordings without changing the actual volume.
      const max = Math.max(0.01, ...p)
      if (!ctrl.signal.aborted) set(p.map((n) => n / max))
    }
    void decode().catch(() => {
      // A source can disallow CORS without preventing native playback.
    })
    return () => {
      ctrl.abort()
      void ac?.close()
    }
  }, [src, mini])

  return (
    <div
      className={'audio-wave' + (mini ? ' audio-wave-mini' : '')}
      aria-hidden="true"
      data-decoded={peaks.length > 0}
    >
      {peaks.map((p, i) => (
        <i key={i} data-played={i < time * peaks.length} style={{ height: Math.max(5, p * 92) + '%' }} />
      ))}
    </div>
  )
}

type PlayerProps = {
  src: string
  compact?: boolean
  autoPlay?: boolean
  onPlaying?: (playing: boolean) => void
  playButton?: Ref<HTMLButtonElement>
  title?: string
  label?: string
  ipa?: string
}

export function AudioPreview(props: PlayerProps) {
  return <Player key={props.src} {...props} />
}

function Player({ src, compact, autoPlay, onPlaying, playButton, title, label, ipa }: PlayerProps) {
  const player = useRef<HTMLAudioElement>(null),
    [loop, repeat] = useState(false),
    [speed, setSpeed] = useState(1),
    [muted, setMuted] = useState(false),
    [playing, play] = useState(false),
    [elapsed, seek] = useState(0),
    [duration, setDuration] = useState(0),
    [problem, error] = useState('')
  function togglePlayback() {
    const el = player.current
    if (!el) return
    error('')
    if (!el.paused) el.pause()
    else
      void el.play().catch((e: Error) => {
        if (e.name !== 'AbortError') error('This preview is unavailable.')
      })
  }
  const time = duration ? Math.min(1, elapsed / duration) : 0
  const seekBar = (
    <Range
      min={0}
      max={1}
      step={0.001}
      aria-label="Seek audio"
      value={time}
      aria-valuetext={Math.round(time * 100) + '%'}
      onChange={(e) => {
        const p = player.current!
        if (Number.isFinite(p.duration)) {
          p.currentTime = +e.target.value * p.duration
          seek(p.currentTime)
        }
      }}
    />
  )
  const Icon = playing ? Pause : Play
  const VolumeIcon = muted ? VolumeX : Volume2
  return (
    <div className={compact ? 'audio-preview' : 'audio-deck'}>
      <audio
        ref={player}
        loop={loop}
        muted={muted}
        autoPlay={autoPlay}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) =>
          setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)
        }
        onTimeUpdate={(e) => seek(e.currentTarget.currentTime)}
        onPlay={() => {
          play(true)
          onPlaying?.(true)
        }}
        onPause={() => {
          play(false)
          onPlaying?.(false)
        }}
        onError={(e) => {
          const media = e.currentTarget
          play(false)
          onPlaying?.(false)
          // Compact players can receive background media errors after a
          // completed clip is rewound or metadata is refreshed. Keep the
          // draft quiet while idle; an explicit Play still reports failure
          // from the rejected play() promise.
          if (media.error?.code !== 1 && (!compact || (!media.paused && !media.ended)))
            error('This preview is unavailable.')
        }}
      />
      <div className={compact ? 'row' : 'audio-transport'}>
        <button
          ref={playButton}
          type="button"
          className="circle"
          aria-label={compact ? (playing ? 'Pause audio' : 'Play audio') : playing ? 'Pause' : 'Play'}
          onClick={togglePlayback}
        >
          <Icon aria-hidden="true" size={20} />
        </button>
        {compact ? (
          seekBar
        ) : (
          <span>
            {elapsed.toFixed(1)} / {duration ? duration.toFixed(1) : '–'} s
          </span>
        )}
      </div>
      {!compact && (
        <>
          <div className="audio-word">
            <span className="eyebrow">{label}</span>
            <strong>{title}</strong>
            {ipa && <span>{ipa}</span>}
          </div>
          <div className="audio-seek" style={{ '--playhead': time * 100 + '%' } as CSSProperties}>
            <AudioWave src={src} time={time} />
            {seekBar}
            <span className="audio-playhead" aria-hidden="true" />
          </div>
          <div className="audio-options">
            <button
              className="audio-loop"
              type="button"
              aria-pressed={loop}
              onClick={() => repeat(!loop)}
            >
              <Repeat size={19} aria-hidden="true" /> Loop
            </button>
            <select
              aria-label="Playback speed"
              value={speed}
              onChange={(e) => {
                const next = Number(e.target.value)
                setSpeed(next)
                if (player.current) player.current.playbackRate = next
              }}
            >
              <option value={0.75}>0.75×</option>
              <option value={1}>1×</option>
            </select>
            <button
              type="button"
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
              onClick={() => setMuted(!muted)}
            >
              <VolumeIcon size={20} aria-hidden="true" />
            </button>
          </div>
        </>
      )}
      <Problem error={problem} />
    </div>
  )
}
