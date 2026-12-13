import { useLayoutEffect } from 'react'
export function useReviewShortcuts(
  enabled: boolean,
  actions: {
    pause: () => void
    toggle: () => void
    bookmark: () => void
    undo: () => void
    replay: () => void
    rate: (n: number) => void
  },
) {
  useLayoutEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.repeat ||
        e.isComposing ||
        e.altKey ||
        document.querySelector('dialog[open]')
      )
        return
      if (e.key === 'Escape') {
        e.preventDefault()
        actions.pause()
        return
      }
      if ((e.target as Element)?.closest?.('input,textarea,select,[contenteditable=true]')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        actions.undo()
        return
      }
      if (e.ctrlKey || e.metaKey) return
      if (e.code === 'Space') {
        // Native controls must keep their keyboard activation behaviour.
        if ((e.target as Element)?.closest?.('button,a[href],[role=button],audio,video')) return
        e.preventDefault()
        actions.toggle()
      } else if (e.key.toLowerCase() === 'b') actions.bookmark()
      else if (e.key.toLowerCase() === 'r') actions.replay()
      else if (/^[1-4]$/.test(e.key)) actions.rate(+e.key - 1)
    }
    if (enabled) window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [actions, enabled])
}
