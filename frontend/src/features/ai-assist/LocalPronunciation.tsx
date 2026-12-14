import { useEffect, useRef, useState } from 'react'

export function LocalPronunciation({ text, lang }: { text: string; lang: string }) {
  const engine = typeof SpeechSynthesisUtterance === 'undefined' ? undefined : window.speechSynthesis
  const spoken = useRef<SpeechSynthesisUtterance | null>(null)
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!engine) return
    const load = () => setVoices(engine.getVoices())
    load()
    engine.addEventListener('voiceschanged', load)
    return () => {
      engine.removeEventListener('voiceschanged', load)
      if (spoken.current) {
        spoken.current = null
        engine.cancel()
      }
    }
  }, [engine])
  const voice = voices.find((v) => v.localService && v.lang.toLowerCase().split(/[-_]/)[0] === lang)
  if (!engine) return null
  function listen() {
    if (!engine || !voice) return
    if (spoken.current) {
      spoken.current = null
      engine.cancel()
      setPlaying(false)
      return
    }
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.voice = voice
    utterance.lang = voice.lang
    spoken.current = utterance
    setFailed(false)
    setPlaying(true)
    const finish = (error: boolean) => {
      if (spoken.current !== utterance) return
      spoken.current = null
      setPlaying(false)
      setFailed(error)
    }
    utterance.onend = () => finish(false)
    utterance.onerror = () => finish(true)
    engine.speak(utterance)
  }
  return (
    <div className="row wrap">
      {voice ? (
        <>
          <button type="button" onClick={listen}>
            {playing ? 'Stop device voice' : 'Listen with device voice'}
          </button>
          <small>
            {failed ? 'Device voice could not play.' : 'Preview only. Not saved to the card.'}
          </small>
        </>
      ) : (
        <small>No installed {lang === 'ja' ? 'Japanese' : 'English'} device voice.</small>
      )}
    </div>
  )
}
