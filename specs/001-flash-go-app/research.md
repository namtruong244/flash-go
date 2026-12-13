# Phase 0 Research & Architecture Decisions: Flash Go

**Feature**: `001-flash-go-app` | **Date**: 2026-12-13

This document resolves all architectural, cloud Always-Free, database modeling, FSRS scheduling, AI/media integration, and security decisions for Flash Go.

---

## R1. Serverless Backend Compute & Custom Domain Ingress (AWS Always Free)

- **Decision**: Deploy the Go backend (`go1.23+`, `chi` v5 router via `github.com/awslabs/aws-lambda-go-api-proxy/chi`) as a single monolithic **AWS Lambda** function compiled for `linux/arm64` (`provided.al2023`, 512 MB RAM) in `ap-southeast-1`, exposed via an **AWS Lambda Function URL** behind **AWS CloudFront** mapped to `api.<custom-domain>` via Cloudflare DNS (DNS-only CNAME + free AWS ACM certificate in `us-east-1`).
- **Rationale**:
  - AWS Lambda Always Free gives **1,000,000 requests/month** and **400,000 GB-seconds/month** permanently, with Go ARM64 cold starts of ~30–60ms and up to 15-minute execution for heavy CSV imports, FSRS batch rescheduling, and ZIP exports.
  - AWS CloudFront Always Free gives **1 TB data transfer out** and **10,000,000 HTTP requests/month** permanently — avoiding AWS API Gateway charges (API Gateway has no Always Free tier after 12 months).
  - CloudFront injects a secret origin-verification header (`X-Origin-Verify`) checked by Lambda middleware (or uses CloudFront OAC with IAM auth) so direct invocation of the raw Function URL is blocked.
- **Alternatives Considered**:
  - *AWS API Gateway HTTP API*: Rejected because free tier expires after 12 months ($1.00/M requests thereafter).
  - *Cloudflare Workers (TypeScript + D1)*: Rejected per user preference for Go backend and Lambda's lack of a 10ms CPU ceiling for CSV/ZIP/FSRS workloads.
  - *Lambda calling Cloudflare D1 via REST API*: Rejected because D1's HTTP API adds cross-cloud latency per query and lacks interactive multi-statement SQL transactions.

---

## R2. DynamoDB Single-Table Design within 25 RCU / 25 WCU Always Free

- **Decision**: Use a single **AWS DynamoDB** table named `flash-go` in `ap-southeast-1` using **Provisioned Capacity** with **2 Global Secondary Indexes (`GSI1`, `GSI2`)**, strictly capped to stay inside the permanent 25 RCU / 25 WCU account-wide Always Free allowance:
  - Base Table: `10 RCU / 10 WCU`
  - `GSI1` (Time-ordered & Trash index): `8 RCU / 8 WCU`
  - `GSI2` (Sparse Study Queue & 14-day Due Forecast index): `7 RCU / 7 WCU`
  - **Combined Total**: `25 RCU / 25 WCU`, **25 GB storage** → guaranteed **$0.00/month**.
- **Rationale**:
  - Every item partitions by `PK = USER#<userId>` (except pre-auth allowlist/config if any), guaranteeing structural tenant isolation and single-digit millisecond latency from Lambda in `ap-southeast-1`.
  - **Sparse `GSI2` for Study Queues & Upcoming Forecast**: Only active, non-suspended, non-archived, non-trashed cards populate `GSI2PK = USER#<userId>#QUEUE`.
    - Review/Learning/Relearning cards use `GSI2SK = DUE#<dueISO>#<deckId>#<cardId>`. A single `Query` with `BETWEEN 'DUE#' AND 'DUE#<endOfTodayISO>'` fetches all due cards across all decks; `BETWEEN 'DUE#<tomorrowISO>' AND 'DUE#<plus14DaysISO>'` computes the entire 14-day Upcoming Reviews chart in one query.
    - New cards use `GSI2SK = NEW#<deckId>#<createdISO>#<cardId>`, letting each deck fetch exactly `newCardsPerDay` items with `Limit`.
  - **Pre-Aggregated `DailyStats` Items**: Every review transaction atomically increments `DAILY#<YYYY-MM-DD>#<deckId>` counters (`reviews`, `recalled`, `againCount`, `studyMs`) so Progress KPIs and 7/30/90-day bar charts read at most ~30–90 small items instead of scanning historical review logs.
  - **Note Browser Search & Filtering**: Notes store a compact normalized lowercase `searchText` field (`word + meaning + tags`). `GSI1PK = USER#<userId>#NOTES`, `GSI1SK = UPDATED#<updatedAtISO>#<noteId>` supports fast cursor-paginated queries filtered by deck/type/tag/substring in Go memory (well under 20ms for personal collections up to 10,000 notes).
  - **30-Day Trash Recovery & Orphan Media Cleanup**: Trashed decks and notes set `GSI1PK = USER#<userId>#TRASH`, `GSI1SK = EXPIRES#<purgeAtISO>#<entityType>#<id>`, and DynamoDB `ttl = deletedAt + 32 days` (safety net). A daily **AWS EventBridge Scheduler** job (14M free invocations/month) invokes a maintenance Lambda entry point to hard-delete items past day 30 and remove unreferenced media from R2.
- **Alternatives Considered**:
  - *DynamoDB On-Demand capacity*: Rejected because AWS DynamoDB Always Free explicitly applies to 25 Provisioned RCU / 25 Provisioned WCU, not On-Demand billing.
  - *Multi-table DynamoDB*: Rejected because splitting 25 RCU/WCU across 6–8 separate tables would starve individual tables and complicate `TransactWriteItems`.

---

## R3. FSRS Scheduling & Session Prefetch Architecture

- **Decision**: Use **`github.com/open-spaced-repetition/go-fsrs`** (official FSRS-5 Go implementation) on the backend as the single source of truth for both Web and future native Mobile clients.
- **Rationale**:
  - Guarantees identical intervals, stability, difficulty, and retention math across desktop web and mobile apps.
  - **Zero-Latency Session Prefetch**: `POST /v1/study/sessions` (and `GET /v1/study/sessions/{sessionId}`) returns the full ordered session card bundle in one payload: card metadata, resolved note fields, template layout/HTML/CSS, direct `media.<domain>` asset URLs, and **precomputed FSRS next-interval previews** (`Again`, `Hard`, `Good`, `Easy` labels + dot-scale weights) for every card. The client preloads upcoming images/audio in the background and renders card flips & transitions locally in < 50ms while submitting ratings asynchronously/idempotently via `POST /v1/study/sessions/{sessionId}/reviews`.
  - **Idempotency & Undo**: Each rating carries a client-generated `reviewEventId` (UUID). `TransactWriteItems` writes the `ReviewLog` with `attribute_not_exists(SK)`, updates the `Card`'s FSRS fields (saving `prevFSRSState` inside the `ReviewLog`), updates `StudySession` cursor/counts, and increments `DailyStats`. Pressing `Ctrl+Z` calls `POST /v1/study/sessions/{sessionId}/undo`, reverting the last card's FSRS state from `ReviewLog.prevState`, decrementing `DailyStats`, and stepping the session cursor back by one.
  - **Re-queueing `Again` Cards**: Cards rated `Again` with a short relearning step (e.g., `10m`) remain re-queued locally inside the active session (or reappear after the step elapses) and are surfaced on Session Complete / Difficult Cards (`Rated Again Today`).
- **Alternatives Considered**:
  - *Client-side FSRS scheduling*: Rejected because duplicating FSRS scheduling across Web and a future Mobile App risks state divergence and split-brain intervals.

---

## R4. Authentication & Multi-Device Session Control (AWS Cognito)

- **Decision**: Use **AWS Cognito User Pool** (Always Free 10,000 MAU) in `ap-southeast-1` configured with:
  - **Google Identity Provider** via OAuth 2.0 Authorization Code + PKCE (primary flow, works identically on React Web SPA and native iOS/Android mobile apps).
  - **Pre-Sign-Up Lambda Trigger** enforcing optional `ALLOWED_EMAILS` personal allowlist.
  - **Custom Auth Challenge (`Email OTP`)** architecture ready as an optional Phase 2/3 pluggable flow (6-digit code, 10-minute TTL, resend/expired states) — disabled by default unless a free email relay or SES credits are configured, avoiding recurring SES cost.
  - **Device Session Registry in DynamoDB** (`PK = USER#<uid>, SK = DEVICE#<deviceSessionId>`): Go Lambda verifies Cognito RS256 JWKS tokens AND checks that the device session is not revoked (cached in Lambda memory for 60s). Clicking `"Sign out on other devices"` marks all other `DEVICE#*` entries revoked while preserving the caller's active browser session.
- **Rationale**: Cognito's built-in `GlobalSignOut` revokes the caller's own refresh token too, whereas our lightweight device-session registry fulfills `"Keep this browser signed in"` cleanly for both Web and Mobile clients.
- **Alternatives Considered**:
  - *Custom JWT auth without Cognito*: Rejected because Cognito gives production-grade Google OIDC federation, JWKS key rotation, and 10k MAU Always Free out of the box.

---

## R5. Media Storage, Streaming ZIP Exports & Cloudflare R2

- **Decision**: Store all user images, audio recordings, and temporary export archives in **Cloudflare R2** (10 GB storage, 1M Class A ops, 10M Class B ops, **$0 egress**) exposed on `media.<custom-domain>` via Cloudflare CDN.
- **Rationale**:
  - Go Lambda uses `aws-sdk-go-v2/service/s3` pointed at R2's S3-compatible endpoint to generate short-lived (5-minute) **Presigned PUT URLs** with strict size (<= 5 MB) and MIME constraints. Clients upload images/audio directly to R2 without passing binary payloads through Lambda.
  - Media objects are keyed immutably (`u/<userHash>/<mediaId>.<ext>`) with `Cache-Control: public, max-age=31536000, immutable`, maximizing CDN cache hits and minimizing R2 Class B operations.
  - **Deck Export ZIP & Full Account Backup ZIP**: Because Lambda Function URLs have a 6 MB buffered payload cap (and streaming large ZIPs over HTTP can drop on slow connections), Lambda builds the ZIP archive using Go's `archive/zip` directly into a temporary R2 object (`exports/<userHash>/<exportId>.zip`), relying on an R2 Lifecycle Rule to auto-delete `exports/` after 24 hours, and returns a presigned download URL.
- **Alternatives Considered**:
  - *AWS S3*: Rejected because S3 Free Tier expires after 12 months and charges egress fees.

---

## R6. Dual-Provider AI Assist (Cloudflare Workers AI + BYOK Gemini)

- **Decision**: Implement a clean Go `ai.Provider` interface supporting two interchangeable backends:
  1. **Cloudflare Workers AI (Default, Always Free 10,000 Neurons/day)**: Invoked via Cloudflare REST API (`/accounts/{accountId}/ai/run/@cf/qwen/qwen2.5-7b-instruct-fast` — chosen over Llama-only options for stronger CJK/Japanese Kanji reasoning alongside English grammar — with fallback to `@cf/meta/llama-3.1-8b-instruct-fast`), enforcing strict JSON output schema parsing and retry/validation in Go.
  2. **Google Gemini API (BYOK)**: Invoked via Gemini REST API (`gemini-2.5-flash`) using the learner's personal API key. The key is encrypted at rest in DynamoDB using **AES-256-GCM** with a 32-byte master key stored in **AWS SSM Parameter Store (Standard Tier — Always Free)** and never returned in plaintext (API returns only `{configured: true, maskedHint: "AIza...1234"}`).
- **Rationale**: Satisfies both zero-cost personal usage (10k Neurons/day ≈ 30–80 Kanji/Cloze distractor generations/day) and higher-quality/higher-volume bursts via user-owned Gemini Free Tier keys, with transparent fallback on HTTP 429 quota limits.
- **Alternatives Considered**:
  - *AWS Bedrock*: Rejected (pay-per-token, no Always Free tier).

---

## R7. Free Image & Audio Discovery (English & Japanese)

- **Decision**:
  - **Image Search (`Find images`)**: Go Lambda proxies searches to **Pexels API** (or **Unsplash API**) free tier using a server-side API key, normalizes thumbnails/attributions, and when the learner picks a photo (with optional crop rectangle), Lambda fetches and stores a cropped/compressed WebP/JPEG copy in R2 so cards never break if external image URLs change.
  - **Audio Search (`Find audio`)**:
    - *English Words*: Query **Free Dictionary API** (`api.dictionaryapi.dev`) and **Wiktionary** for authentic US/UK MP3 recordings and IPA phonetics (`/pɝːtʃ/`, `/pɜːtʃ/`).
    - *English Sentences & Japanese Words/Sentences*: Use free TTS fallback (Cloudflare Workers AI MeloTTS/Deepgram-free or Edge-compatible TTS / Web Speech preview) cached in R2 upon selection, complemented by direct **File Upload** and **In-Browser Microphone Recording** (`MediaRecorder` capturing WebM/Opus or WAV with Web Audio API peak waveform extraction on the client).
- **Rationale**: Avoids paid AWS Polly (12-month free only) while faithfully supporting every UI control on `English Audio Search` (US/UK tabs, Word/Example tabs, IPA, waveform scrub, loop, 0.75× speed, Upload, Record).

---

## R8. Card Template Sandboxing & Field Notes Paper Texture

- **Decision**:
  - **Mustache Template Engine**: Implement a minimal deterministic Mustache parser (`{{Field}}`, `{{#Field}}...{{/Field}}`, `{{^Field}}...{{/Field}}`) in both Go (for save-time validation and field reference diagnostics) and TypeScript (for instant live preview in `Template Code`).
  - **XSS & CSS Isolation**: Sanitize rendered custom HTML using `bluemonday` (server validation) and `DOMPurify` (client render), and render custom card HTML/CSS inside an isolated Shadow DOM container (or scoped stylesheet container) so custom CSS never breaks application layout.
  - **Field Notes Paper Shader (`design/flash-go-assets/field-page.glsl`)**: Compile a one-time offscreen WebGL/Canvas 256×256 seamless tile of the procedural fibre/mottle/tooth shader at startup and expose it as a CSS custom property (`--fg-paper-texture`), preserving exact visual fidelity to `design/flash-go.pen` with zero continuous GPU overhead.
- **Alternatives Considered**:
  - *Live WebGL canvas behind every card*: Rejected because multiple WebGL contexts degrade battery life and exceed browser context limits in lists/grids.
