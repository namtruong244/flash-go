# Again: short retries, not a second copy of each card

## Reproduction and cause

On `076ea80`, two new Basic cards both showed **Again · 1 min**. Rating both Again returned `completed: true` on the second POST in the real Chromium + local Go demo. The problem was **session dispatch**, not a missing FSRS implementation:

- [The Go dependency](../backend/go.mod) is `go-fsrs/v3 v3.3.1`. [The scheduler](../backend/internal/study/scheduler.go) calls `NewFSRS(...).Repeat` for submitted ratings and all four previews. It uses FSRS-5 parameters, deterministic intervals and the deck's configured relearning steps.
- [The review handler](../backend/internal/httpapi/review.go) recorded the state and the historical list of failed cards, but advanced the original cursor every time. It always returned a null retry card. Prior tests actually expected that premature completion. This missed the [R3 same-session requirement](../specs/001-flash-go-app/research.md).
- The new regression starts with A and B. **Again A → Again B** returns to A. Pause, reload, resume, fail A once more and undo: A and B still need to be recalled. Good A → Good B finishes with two distinct cards, four saved ratings and two recalls. The undone grade is not included.

## Policy

[Anki separates relearning steps](https://docs.ankiweb.net/manual/deck-options) from the scheduling algorithm. Its [learn-ahead preference](https://docs.ankiweb.net/manual/preferences) allows short steps to appear early when other work runs out. Flash Go uses that idea for failed cards, not a complete Anki scheduler port:

- **Again** on a new card is 1 minute; another Again while learning is 5 minutes. A lapse on a graduated review uses the assigned deck preset (default 10 minutes). These are scheduled intervals, not a forced delay when no other work remains.
- A short failure (strictly under 20 minutes) moves to the tail, behind the other preloaded cards. A singleton can therefore return immediately. On that retry, any still-short step, including Hard or an intermediate Good, rotates again. Graduation removes it from the pending queue. A step of 20 minutes or longer keeps its real due date for a later session.
- Order is FIFO, not Anki's full timed priority scheduler: a due retry does not interrupt unseen cards; retries with differing delays stay in grade order. The threshold is fixed. New cards first rated Hard/Good without a prior failure retain their scheduled due times rather than adding an extra automatic pass.
- Repeats do not add cards to the initial session allowance (at most 500 IDs). Each actual grade still gets its own UUID, FSRS transition and progress record. `currentIndex` counts settled cards in the bounded queue; `reviewedCount` counts grading attempts. In the completion summary `totalCards` counts distinct graded cards; recall rate uses attempts. The Difficult Cards link remains historical.
- The browser moves to a preloaded question without a network round trip. Before grading **the same card** again, it waits for fresh FSRS previews from the prior write. During an outage, reconnect and sync the saved rating; the browser preserves its UUID across reloads. This is not full offline study.
- Existing sessions are not rewritten retroactively. Only new grades schedule rotations. Old outbox events without preconditions still use UUID and cursor checks. Current clients echo `expectedCardEventId` and `expectedRequeue` to prevent a stale tab or changed preset from silently accepting an invalid transition. Reload the frontend and restart the API together.

## Repeatable checks

Run from the checkout root, with project dependencies and Chromium installed:

```sh
(cd backend && go test -count=1 ./internal/httpapi ./internal/study)
python3 tools/verify_openapi.py
(cd frontend && pnpm test:demo business.spec.ts --grep 'all Again|singleton Again|keyboard review|rating boundaries')
```

[HTTP tests](../backend/internal/httpapi/requeue_test.go) cover repeated single-card failures, stale tokens, UUID replay, undo, quota accounting, 19/20-minute boundaries, long and multi-step presets, deleted notes and superseding sessions. [Demo tests](../frontend/tests/demo/business.spec.ts) drive real buttons and keyboard shortcuts, including a deliberately dropped response after a real accepted write and a second tab on the same singleton. They use disposable loopback data, not a production account.
