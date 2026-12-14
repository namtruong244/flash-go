# When does a card come back?

A fresh card rated **Again** is still in learning. So is a fresh card rated **Hard** or **Good**. The Go API chooses the next step, the due time and the next card. Closing the summary is not required to see a short step. If a single card is all that's left, even a ten-minute step can reappear immediately.

The first Flash Go implementation (`076ea80`) recorded a failure but advanced the cursor unconditionally. The first repair rotated failed cards in a FIFO queue. Neither matched Anki: the **next scheduling state and its due time**, not the rating name or a history of failures, decide what remains in the session. This revision also supersedes the FSRS-5 engine choice in the [original plan](../specs/001-flash-go-app/plan.md).

## What to expect with the default preset

The table shows nominal delays, before short-term jitter and away from the daily rollover. “Review” means a whole-day interval calculated from memory and target retention, not a fixed number of days.

| Current state | Again | Hard | Good | Easy |
| --- | --- | --- | --- | --- |
| New or first learning step | First step, 1 min | Stay, 5 min 30 s (shown as 6 min) | Last step, 10 min | Graduate to review |
| Last learning step | Reset to 1 min | Stay, 10 min | Graduate to review | Graduate to review |
| Graduated review | Record one lapse; relearn in 10 min | Review | Review | Review |
| Relearning, default single step | Repeat 10 min | Stay, 15 min | Return to review | Return to review |

With multiple relearning steps, Again resets to the first, Good advances one, and Easy skips the remainder. On the first step Hard uses the mean of the first two delays, or 1.5 times the single delay. A further Again in relearning does not count a second lapse. **Again → Good → Good** on a new card is three attempts on one distinct card, not three introductions. The [learning-step rules](https://github.com/ankitects/anki/blob/26.11/rslib/src/scheduler/states/steps.rs) and [deck defaults](https://github.com/ankitects/anki/blob/26.11/rslib/src/deckconfig/mod.rs) are separate from the FSRS equations.

## Model and reference

The comparison target is [Anki 26.11](https://github.com/ankitects/anki/releases/tag/26.11), commit `3bd448040c3dd432134fa2e0284dd9a703b0b726`, with FSRS enabled. Its [lockfile](https://github.com/ankitects/anki/blob/3bd448040c3dd432134fa2e0284dd9a703b0b726/Cargo.lock) pins [fsrs 6.6.2](https://docs.rs/crate/fsrs/6.6.2/source/src/model.rs), crate SHA-256 `89836c0a26b347b585b23824034600b69bfc7f0b0112d0cd656791799eb3a717`. Anki itself is an external behavioral reference and test oracle; the app does not import or ship its code.

- [Go scalar inference](../backend/internal/study/fsrs6.go) uses the 21 FSRS-6 weights, parameter bounds, short-term and elapsed-day transitions, and learned decay. See [fsrs-rs BSD notice](../backend/internal/study/LICENSE.fsrs-rs). Intermediates are float32. Intervals use unrounded memory, then stability and difficulty are stored at 0.0001 and 0.001 precision, respectively.
- [Choices](../backend/internal/study/scheduler.go) produces all four previews and submitted transitions. Default target retention is 90% (Flash Go range 70–99%); maximum interval 36,500 days. Hard/Good/Easy on a review are constrained together, in that order, subject to the cap.
- [Interval spreading](../backend/internal/study/spread.go) uses Anki-style review bands at 2.5, 7 and 20 days. Short intraday delays add a nonnegative number of seconds below the smaller of 25% of the step and five minutes. As in Anki the button shows the nominal learning step. A stable draw based on card ID and repetition makes reloads and retries repeatable; Flash Go ULIDs and Anki numeric IDs do **not** generate identical random draws.

## Ordering, clocks and counts

1. Due intraday steps come first. Then come ordinary reviews, day-learning and new cards, mixed by default; session options may change the new/review order.
2. Once ordinary work runs out, look ahead at most 20 minutes, inclusive, in effective due order. If the just-rated learner would immediately repeat ahead of another available learner, the queue can put it one second behind that alternative. The card retains its real due time. See [Anki's learning queue](https://github.com/ankitects/anki/blob/26.11/rslib/src/scheduler/queue/learning.rs) and [learn-ahead preference](https://docs.ankiweb.net/manual/preferences).
3. On each submission and resume, [the server](../backend/internal/httpapi/review.go) refreshes priority. A step outside the window is not forced early; if the rest of the session runs long enough it can become eligible. A completed session does not reopen. Later steps are available from a subsequent session.
4. Scheduling days and per-deck limits roll over at **04:00 in the learner's IANA zone**. A nominal step reaching the next boundary becomes day-learning. Today’s introductions and reviews count toward the review budget, but same-day learning repetitions do not. Day-learning uses a review slot. Explicit session limits can override preset limits.
5. **Reports retain civil dates.** History, streaks and daily activity follow the local date of the attempt. Upcoming uses the local date of the due instant, counting overdue cards today. At 00:15, the review history is on the new date while the study allowance still belongs to the day that began at 04:00 yesterday. There is no rewrite of historical dates.
6. Sessions preload at most 500 distinct IDs. Repeats reuse those IDs. The cursor counts settled cards, `reviewedCount` counts non-undone attempts, and the completion summary’s `totalCards` counts distinct graded cards. Recall uses attempts; Difficult Cards is a historical Again list, not the active queue.

## Existing collections and clients

- No bulk rewrite on startup. The built-in `everyday` preset upgrades only the exact former stock vector or a missing vector. The pinned `go-fsrs/v3` dependency is used only for recognizing those old defaults, not for inference. Custom 19-weight presets, including clones of the old defaults, retain their saved values and use the upstream compatibility extension (exponent 0, decay 0.5). A custom 21-weight vector is also accepted. Invalid lengths are rejected.
- Existing memory, reviews, due instants and repetitions are retained. New grades use the effective preset. An old learning card without a persisted second-step index and an exact ten-minute delay is recognized when graded. Explicit “apply to existing” can recalculate dates and normalize an active relearning step, without resetting memory or history.
- A legacy active session can resume previously queued Again cards. Pending step tokens are upgraded lazily; already completed sessions stay complete. Deploy browser and API together. If a saved face has been superseded or the expected intraday outcome changed, refresh rather than grading a different step.
- The [browser](../frontend/src/features/study/learningQueue.ts) uses API delays to display preloaded prompts without a round trip, then reconciles the authoritative ordered IDs and event-specific face. It waits for the preceding write's intervals before grading **that same card** again. A lost response can be replayed with its original UUID without another grade. This is not full offline scheduling. Undo restores the prior memory snapshot, queue and counters, but cannot undo a superseding review in another session.

## Evidence and limits

[Golden vectors](../backend/internal/study/testdata/anki-26.11.json) come from the official Python package's Rust backend, not Flash Go. Five independent paths produce 34 answer sets × 4 options = **136 comparisons**: new, same-day, overdue, lapse, multistep relearning, 85/90/97% targets and a custom 19-weight vector. The [Go test](../backend/internal/study/anki_test.go) checks state, remaining steps, nominal seconds, days and raw memory (difficulty tolerance 0.000002, stability tolerance the larger of 0.000002 and 0.0002%). It also checks exact stored float32 values and lapses on the chosen path. Random spread is disabled for this comparison via Anki test mode. Separate Go tests cover spread bounds, time zones, 04:00, the look-ahead boundary, long and short steps, quotas, undo, legacy state, stale clients and lost acknowledgments.

Run the offline fixtures and browser checks with project dependencies installed:

```sh
(cd backend && go test -race ./internal/httpapi ./internal/study)
python3 tools/verify_openapi.py
(cd frontend && pnpm test:demo tests/demo/business.spec.ts)
```

To regenerate the oracle on a POSIX system, use a disposable Python 3.12 environment. The generator uses a temporary Anki collection and no personal data. Normal application builds and tests require neither Anki nor this environment.

```sh
python3.12 -m venv /tmp/flash-go-anki-oracle
/tmp/flash-go-anki-oracle/bin/python -m pip install 'anki==26.11'
/tmp/flash-go-anki-oracle/bin/python tools/generate_anki_vectors.py
git diff --exit-code -- backend/internal/study/testdata/anki-26.11.json
```

**Scope:** these tests are not proof of every Anki configuration. Flash Go keeps its own default limits (4 new, 100 reviews), a bounded preloaded selection, stable tie ordering and fixed 04:00/20-minute/new-learning defaults. It does not reproduce Anki’s random seeds, deck hierarchy, sibling burying, leech actions, easy days, parameter optimization, experimental empty steps, sync or collection import. Cards outside the initial selection are not drawn into a running session. The Go scheduler counts local study dates across DST; exceptional transitions and every interval rounding boundary have not been compared against Anki.
