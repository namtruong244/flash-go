import type { Card, Rating, Review, Session } from '../../api/models'

const time = (card: Card) => (card.learningDue ? Date.parse(card.learningDue) : Infinity)

// No scheduling model in the browser. Use the server's precomputed delays
// only to show a preloaded face while the durable review outbox is draining.
export function advance<T extends Session>(
  session: T,
  rating: Rating,
  eventId: string,
  durationMs: number,
  now: number,
): T {
  const idx = session.currentIndex
  const current = session.cards[idx]
  const requeue = current.requeueRatings?.includes(rating)
  const rest = session.cards.slice(idx + 1)
  const main = rest.filter((card) => !card.learningDue)
  const learners = rest.filter((card) => card.learningDue)
  const graded = { ...current, cardEventId: eventId }
  if (requeue) {
    let due = now + (current.requeueDelayMs?.[rating] || 0)
    if (!main.length && learners.length && time(learners[0]) >= due) {
      due = time(learners[0]) + 1000
    }
    learners.push({ ...graded, pendingPreview: true, learningDue: new Date(due).toISOString() })
  }
  learners.sort((a, b) => time(a) - time(b))
  const settled = session.cards.slice(0, idx)
  if (!requeue) settled.push(graded)
  return {
    ...session,
    cards: [
      ...settled,
      ...learners.filter((c) => time(c) <= now),
      ...main,
      ...learners.filter((c) => time(c) > now),
    ],
    currentIndex: settled.length,
    reviewedCount: session.reviewedCount + 1,
    studyTimeMs: session.studyTimeMs + durationMs,
    canUndo: true,
  }
}

export function reconcile<T extends Session>(session: T, eventId: string, result: Review): T {
  // An earlier ACK may arrive after several optimistic grades. Refresh this
  // specific face only, without rewinding any of the later pending grades.
  const face = result.requeueCard
  const updated = face
    ? session.cards.map((card) =>
        card.cardEventId === eventId ? { ...face, bookmarked: card.bookmarked } : card,
      )
    : session.cards
  if (!result.orderedCardIds || result.reviewedCount !== session.reviewedCount)
    return { ...session, cards: updated }
  const byId = new Map(updated.map((c) => [c.cardId, c]))
  const cards = result.orderedCardIds.map((id) => byId.get(id)).filter((c): c is Card => !!c)
  // An ID absent from a stale bundle must never shift the grading cursor.
  if (cards.length !== result.orderedCardIds.length) return { ...session, cards: updated }
  return {
    ...session,
    cards,
    totalCards: cards.length,
    currentIndex: result.currentIndex,
    serverTime: result.serverTime,
  }
}
