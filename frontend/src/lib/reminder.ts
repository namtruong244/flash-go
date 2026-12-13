import { useEffect } from 'react'
import type { User } from '../api/models'
import { useToast } from '../design-system'

// Local cue while the app is open. No browser permission request, push
// service or timezone conversion by adding fixed offsets.
export function reminderDate(now: Date, timezone: string, time: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const p = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return p.hour + ':' + p.minute === time ? [p.year, p.month, p.day].join('-') : ''
}
export function useReminder({
  userId,
  reminderEnabled,
  reminderTime,
  timezone,
  dailyGoalMinutes,
}: User) {
  const toast = useToast()
  useEffect(() => {
    if (!reminderEnabled) return
    const key = 'flash-go.last-reminder.' + userId
    let seen = ''
    function check() {
      if (document.hidden || document.querySelector('dialog[open],.toast,.review')) return
      const date = reminderDate(new Date(), timezone, reminderTime)
      if (!date || seen === date) return
      seen = date
      try {
        if (localStorage.getItem(key) === date) return
        localStorage.setItem(key, date)
      } catch {
        /* Memory fallback while the tab stays open. */
      }
      toast('Time to study · ' + dailyGoalMinutes + ' minutes today.')
    }
    check()
    const timer = setInterval(check, 15000)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [toast, userId, reminderEnabled, reminderTime, timezone, dailyGoalMinutes])
}
