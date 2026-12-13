import { useSyncExternalStore } from 'react'
import { APIError, api, queryClient } from '../api/client'
import type { Rating, Review } from '../api/models'

export type EventData = {
  sessionId: string
  reviewEventId: string
  cardId: string
  rating: Rating
  expectedCardEventId?: string
  expectedRequeue?: boolean
  durationMs: number
}
type Saved = { event: EventData; queuedAt: number }
type State = { count: number; error: string; conflict: string }
const valid = (e: EventData | null | undefined) => !!(e?.sessionId && e?.cardId && e?.reviewEventId)

// One localStorage key per event: acknowledgments in one open tab cannot
// overwrite the different ratings that another tab has not sent yet.
class Outbox {
  readonly key: string
  events: EventData[] = []
  listeners = new Set<() => void>()
  onsaved = new Map<string, (result: Review) => void>()
  state: State = { count: 0, error: '', conflict: '' }
  inflight?: Promise<void>
  private lastQueueTime = 0
  constructor(uid: string) {
    this.key = 'flash-go.reviews.' + uid
    try {
      const legacy: unknown = JSON.parse(localStorage.getItem(this.key) || '[]')
      if (!Array.isArray(legacy) || legacy.some((e) => !valid(e))) throw Error('Invalid browser data.')
      for (const item of legacy as EventData[]) {
        if (!localStorage.getItem(this.eventKey(item.reviewEventId))) this.persist(item)
      }
      if (legacy.length) localStorage.removeItem(this.key)
      const pending: Saved[] = []
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)
        if (!key?.startsWith(this.key + '.pending.')) continue
        const raw = localStorage.getItem(key)
        if (raw === null) continue
        const saved = JSON.parse(raw) as Saved | null
        if (!valid(saved?.event) || !Number.isSafeInteger(saved?.queuedAt))
          throw Error('Invalid browser data.')
        pending.push(saved!)
      }
      pending.sort(
        (a, b) => a.queuedAt - b.queuedAt || a.event.reviewEventId.localeCompare(b.event.reviewEventId),
      )
      this.events = pending.map((row) => row.event)
      this.lastQueueTime = Math.max(this.lastQueueTime, pending.at(-1)?.queuedAt || 0)
      this.update()
    } catch {
      this.update('Cannot read saved reviews. Check browser storage before continuing.')
    }
  }
  eventKey(id: string) {
    return this.key + '.pending.' + id
  }
  private persist(event: EventData) {
    const queuedAt = (this.lastQueueTime = Math.max(this.lastQueueTime + 1, Date.now() * 1_000))
    localStorage.setItem(this.eventKey(event.reviewEventId), JSON.stringify({ event, queuedAt }))
  }
  update(error = '', conflict = '') {
    this.state = { count: this.events.length, error, conflict }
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
    if (this.state.conflict) throw Error('Resolve the conflicting rating first.')
    this.persist(event)
    this.events.push(event)
    this.onsaved.set(event.reviewEventId, onSaved)
    this.update()
    void this.flush()
  }
  flush(): Promise<void> {
    if (!this.inflight && this.events.length && !this.state.conflict) {
      this.inflight = this.drain().finally(() => {
        this.inflight = undefined
      })
    }
    return this.inflight ?? Promise.resolve()
  }
  discardConflict(): boolean {
    const id = this.state.conflict
    if (!id || this.events[0]?.reviewEventId !== id || this.inflight) return false
    try {
      localStorage.removeItem(this.eventKey(id))
    } catch {
      this.update('The browser could not update local storage.', id)
      return false
    }
    this.events.shift()
    this.onsaved.delete(id)
    this.update()
    return true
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
        localStorage.removeItem(this.eventKey(data.reviewEventId))
        this.events.shift()
        this.onsaved.get(data.reviewEventId)?.(result)
        this.onsaved.delete(data.reviewEventId)
        this.update()
      }
      void queryClient.invalidateQueries({
        predicate: (q) => /^\/(study\/today|progress|decks)/.test(String(q.queryKey[0])),
      })
    } catch (e) {
      const conflict =
        e instanceof APIError && (e.status === 409 || e.status === 404)
          ? this.events[0]?.reviewEventId
          : undefined
      this.update(e instanceof Error ? e.message : 'Review not synced.', conflict)
    }
  }
}

const boxes = new Map<string, Outbox>()
export function outbox(uid: string) {
  const demo =
    import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE === '1'
      ? sessionStorage.getItem('flash-go.demo-key')
      : null
  const key = demo ? uid + '.demo.' + demo : uid
  if (!boxes.has(key)) boxes.set(key, new Outbox(key))
  return boxes.get(key)!
}
export function retryReviews(uid: string) {
  void outbox(uid).flush()
}
export function discardConflictingReview(uid: string) {
  return outbox(uid).discardConflict()
}
export function useOutbox(uid: string) {
  const box = outbox(uid)
  return useSyncExternalStore(box.subscribe, box.snapshot)
}
