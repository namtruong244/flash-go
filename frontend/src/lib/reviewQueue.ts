import { useSyncExternalStore } from 'react'
import { api, queryClient } from '../api/client'
import type { Rating, Review } from '../api/models'

export type EventData = {
  sessionId: string
  reviewEventId: string
  cardId: string
  rating: Rating
  durationMs: number
}
type State = { count: number; error: string }
// Durable idempotency keys survive a refresh. Store no note contents, credentials or answers.
class Outbox {
  readonly key: string
  events: EventData[]
  listeners = new Set<() => void>()
  onsaved = new Map<string, (result: Review) => void>()
  state: State
  inflight?: Promise<void>
  constructor(uid: string) {
    this.key = 'flash-go.reviews.' + uid
    try {
      const events: unknown = JSON.parse(localStorage.getItem(this.key) || '[]')
      if (!Array.isArray(events) || events.some((e) => !e?.sessionId || !e?.cardId || !e?.reviewEventId))
        throw Error('Invalid browser data.')
      this.events = events
      this.state = { count: this.events.length, error: '' }
    } catch {
      this.events = []
      this.state = {
        count: 0,
        error: 'Cannot read saved reviews. Check browser storage before continuing.',
      }
    }
  }
  update(error = '') {
    this.state = { count: this.events.length, error }
    for (const fn of this.listeners) fn()
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  snapshot = () => this.state
  push(event: EventData, onSaved: (result: Review) => void) {
    const events = [...this.events, event]
    localStorage.setItem(this.key, JSON.stringify(events))
    this.events = events
    this.onsaved.set(event.reviewEventId, onSaved)
    this.update()
    void this.flush()
  }
  flush(): Promise<void> {
    if (!this.inflight && this.events.length) {
      this.inflight = this.drain().finally(() => {
        this.inflight = undefined
      })
    }
    return this.inflight ?? Promise.resolve()
  }
  private async drain() {
    this.update()
    try {
      while (this.events.length) {
        const { sessionId, ...data } = this.events[0]
        const result = await api<Review>(
          '/study/sessions/' + encodeURIComponent(sessionId) + '/reviews',
          'POST',
          data,
        )
        this.events.shift()
        localStorage.setItem(this.key, JSON.stringify(this.events))
        this.onsaved.get(data.reviewEventId)?.(result)
        this.onsaved.delete(data.reviewEventId)
        this.update()
      }
      void queryClient.invalidateQueries({
        predicate: (q) => /^\/(study\/today|progress|decks)/.test(String(q.queryKey[0])),
      })
    } catch (e) {
      this.update(e instanceof Error ? e.message : 'Review not synced.')
    }
  }
}
const boxes = new Map<string, Outbox>()
export function outbox(uid: string) {
  if (!boxes.has(uid)) boxes.set(uid, new Outbox(uid))
  return boxes.get(uid)!
}
export function retryReviews(uid: string) {
  void outbox(uid).flush()
}
export function useOutbox(uid: string) {
  const box = outbox(uid)
  return useSyncExternalStore(box.subscribe, box.snapshot)
}
