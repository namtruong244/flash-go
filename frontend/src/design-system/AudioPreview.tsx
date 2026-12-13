import { useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { Btn, Problem, Toggle } from './index'
import { Range } from './controls'

// Only the search panel needs a second, decoded copy for drawing peaks.
// Compact previews keep the original media URL and do not start another fetch.
export function AudioPreview({ src, compact = false }: { src: string; compact?: boolean }) {
  return <Player key={src} src={src} compact={compact} />
}

function Player({ src, compact }: { src: string; compact: boolean }) {
  const player = useRef<HTMLAudioElement>(null),
    [peaks, set] = useState<number[]>([]),
    [loop, repeat] = useState(false),
    [slow, slower] = useState(false),
    [playing, play] = useState(false),
    [time, seek] = useState(0),
    [problem, error] = useState('')
  useEffect(() => {
    if (compact) return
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
  }, [src, compact])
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
        if (Number.isFinite(p.duration)) p.currentTime = +e.target.value * p.duration
      }}
    />
  )
  const Icon = playing ? Pause : Play
  return (
    <div className={compact ? 'audio-preview' : 'stack'}>
      <audio
        ref={player}
        loop={loop}
        src={src}
        preload="metadata"
        onTimeUpdate={(e) => seek(e.currentTarget.currentTime / (e.currentTarget.duration || 1))}
        onPlay={() => play(true)}
        onPause={() => play(false)}
      />
      {compact ? (
        <div className="row">
          <button
            type="button"
            className="circle"
            aria-label={playing ? 'Pause audio' : 'Play audio'}
            onClick={togglePlayback}
          >
            <Icon aria-hidden="true" size={19} />
          </button>
          {seekBar}
        </div>
      ) : (
        <>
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

          {seekBar}
          <div className="row spread">
            <Btn className="compact" icon={Icon} onClick={togglePlayback}>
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
        </>
      )}
      <Problem error={problem} />
    </div>
  )
}
