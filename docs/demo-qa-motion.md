# Local demo QA: motion and rapid interaction

## 2026-12-14 · Surface motion retest

Chromium 158.0.8127.0 passed **8/8 motion tests** in the local demo. At 390 × 844, browser animation events confirmed entrances on the Study dashboard, deck cards, Create deck dialog and profile menu. With reduced motion enabled, these surfaces appeared immediately. Escape returned keyboard focus to the opener in both modes.

[Surface motion](../frontend/src/design-system/motion.css) now uses 140–160 ms entrances and an 80 ms review reveal. All 20 rapid Basic card changes showed active face animations without grading a card. Switching reduced motion on mid-session removed the face and rating animations without disabling Space. The delayed-save and duplicate grade checks still passed. The older cross-browser measurements below are **not** a WebKit or Firefox retest of this change.

## 2026-12-13 · Baseline

[Playwright suite](../frontend/tests/demo/motion.spec.ts) · Linux, headless, Vite + disposable Go API. No credentials, live AI or object storage.

**Retest:** Chromium 158.0.8127.0 passed 6/6 in 17.3 s. WebKit 27.2 passed 6/6 in 18.9 s. These are separate single-worker runs, not physical Chrome, Safari or mobile-device measurements. Firefox could not create a local profile here; no local Firefox pass is claimed.

### Finding and fix

On the original build, emulating `prefers-reduced-motion: reduce` still produced a complete 140 ms `box-shadow` transition on **Create deck** in Chromium. The accessibility setting did not change the behavior. [The stylesheet](../frontend/src/style.css) now disables transitions on links, buttons and sortable rows under this preference, including the drag library's inline transform transition. Hover feedback and keyboard reordering remain available.

Both engines reported 140 ms for normal hover and 0 s with no transition events under reduced motion. The button's final shadow changed without changing its bounding box. Keyboard sorting produced a transform transition normally and none when reduced. Moving **Front** below **Back** worked in both cases; closing without saving and reopening restored the original order.

### Other checks

- At 390 × 844, activated **Create deck** directly from its hover transition-start event. Verified the animation reported a running state at activation. Kept the unsaved name through resizing to 760 × 830, 768 × 1024, 1440 × 960 and 360 × 800. The dialog remained inside the viewport with no horizontal overflow. Escape dismissed the draft.
- Switched Progress → Study → Decks → Study → Progress in sequence. The final active link, heading and dashboard agreed. The test caught no page errors or visible alerts.
- Flipped a Basic card 20 times without submitting a review. Card contents change immediately; no CSS animation on the card face was detected. These are state changes, not a 3D flip effect.
- Submitted two same-turn grade keydowns and an extra grade keypress. Only the first response was recorded. Held the first HTTP POST, switched to 390 × 844 and rated the second card by click. The UI advanced without waiting; the second request stayed queued until release. After returning to desktop and finishing, the API saw four distinct event IDs for the four cards in order. The test delays transmission, not the server's response payload.

### Timing evidence

Numbers below are from the passing runs. The hover probe samples consecutive animation-frame callbacks for about 300 ms. The review probe measures synthetic Space dispatch to the first animation-frame callback observing the expected DOM state. Neither measures display presentation, physical input latency or sustained FPS.

| Engine | Hover callback intervals, median / p95 (19 samples) | Review changes, median / p95 / max (20 samples) | Review changes >50 ms |
| --- | --- | --- | --- |
| Chromium | 16.7 / 16.8 ms | 18.4 / 23.3 / 25.1 ms | 0 |
| WebKit | 16 / 21 ms | 34 / 52 / 57 ms | 3 |

During an earlier concurrent run with both engines, TypeScript checking and active source edits, Chromium's maximum was 1,535.1 ms and some navigation or review assertions timed out. These failures did not recur in the separate runs. The loaded run is not evidence of a specific rendering cause. Timing is logged and attached, not used as a pass threshold.

## Reproduce

From the repository root, with Go and frontend dependencies installed and the default local ports free:

```sh
cd frontend
pnpm exec playwright install --with-deps chromium webkit
pnpm test:demo --browser chromium motion.spec.ts
pnpm test:demo --browser webkit motion.spec.ts
```

The demo config starts both local services. Use separate invocations so each starts with a fresh in-memory dataset. Each review test creates its own four-note deck; it does not consume a starter queue.
