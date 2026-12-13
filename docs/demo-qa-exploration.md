# Exploratory QA: local demo

**2026-12-13 · Chromium 158.0.8127.0 · 1440 × 960 · Playwright + the loopback Go API**

The first pass used unscripted probes against a disposable, seeded in-memory database. All six Playwright regression tests below passed on the final local run (20.5 s). All decks, ratings, uploads and storage samples were synthetic. No real accounts, cloud databases, external AI/media providers or paid services were used. These results do not establish production readiness or cross-browser coverage.

## Findings and retests

| Priority | How to reproduce | Expected | Initial result → retest |
| --- | --- | --- | --- |
| P1 | Open one three-card session in two tabs. Reveal both. Rate 3 in A, then 4 in B. Reload B. | Reject the stale rating without blocking other reviews. | B received 409 and repeatedly offered the same failing retry. Even a different session stayed on Loading. **Fixed:** B offers explicit discard and reload, returns to card 2 at 1/3, then accepts a new rating at 2/3. |
| P2 | Select A.csv, map columns, choose **Change file** and do not select another file. | Require a new selection. | Empty file input still allowed mapping A.csv. **Fixed:** Map columns is disabled until a file is selected. |
| P2 | In a review, focus Bookmark and press Space. | Activate Bookmark without revealing the answer. | Initially revealed the answer while Bookmark stayed off. See the dedicated keyboard case in `frontend/tests/demo/ux.spec.ts`. |
| P3 | Import the sample tone and image, requesting filenames ending in .mp3 and .jpg. | Returned names should agree with the bytes and MIME types. | WAV and PNG bytes had .mp3 and .jpg names. **Fixed:** the final API returned `pronunciation.wav` (audio/wav) and `field-photo.jpg` (image/jpeg), both with 201. |
| P3 | In a fresh demo, import both media fixtures and request 126 upload reservations. Request one more. | Reject the 129th object and explain how to reset. | Initially returned only “Unable to authorize upload.” **Fixed:** 503 now explains the local limit and restart procedure; demo status remains healthy. |

## Other probes

- **Network response loss:** send a rating through the real API, observe 200, drop only its browser response, then retry. The client offered retry (not discard), reused the same event ID, received a deduplicated success, and kept the cursor at 1/3 through reload and browser Back.
- **Independent tabs:** interrupt a rating before the server receives it in tab A. Tab B saves a different session successfully. Reloading A resubmits the original event UUID and advances to 1/3 without losing that rating.
- **Queued event migration:** seed a synthetic legacy queue with a missing session followed by a valid rating. The first request returned 404; explicit discard removed only that entry. The second UUID reached the server and advanced one card.
- **Keyboard and stale content:** double-pressing 3 sent only one rating. Pressing B and 3 while paused left the cursor at zero. Removing the next note before resuming showed the next valid prompt at 0/2.
- **CSV recovery:** an unclosed quote, duplicate headers, invalid UTF-8 and a header-only file all stopped before commit. After correcting the file, double-clicking **Skip 1 row** generated one commit: two new notes and cards, one case-insensitive duplicate, one invalid row.
- **Empty and removed records:** an empty deck offered **Add first note**. Reloading a deleted deck displayed **Deck not found**. Archiving all decks produced a caught-up dashboard and zero active cards; restoring them recovered the library.
- **Upload bounds:** reservations of zero bytes and 5 MiB + 1 byte both returned 400. The 128-object cap was checked separately to avoid filling the shared test fixture.

## Repeat the browser regressions

From a checkout with Go, the frontend dependencies and Playwright Chromium installed, run:

```sh
cd frontend
pnpm exec playwright test --config playwright.demo.config.ts tests/demo/explore.spec.ts
```

The config starts a new demo, so stop any existing demo on the default ports first. Keep the Vite source tree unchanged during the run: hot reload can reset the file chooser mid-test. The tests refuse to run against a non-loopback URL or a server not reporting seeded in-memory fixture mode. They use real API responses. Two network-failure cases deliberately interrupt a local request or response; neither fabricates a successful save.
