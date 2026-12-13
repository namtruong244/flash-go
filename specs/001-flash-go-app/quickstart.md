# Quickstart & End-to-End Validation Guide: Flash Go

**Feature**: `001-flash-go-app` | **Date**: 2026-12-13

This guide documents local development prerequisites, run/test commands, Always Free deployment steps, and end-to-end validation scenarios proving conformance with [spec.md](./spec.md), [data-model.md](./data-model.md), and [contracts/openapi.yaml](./contracts/openapi.yaml).

---

## 1. Prerequisites

- **Go**: `1.23+` (backend API, FSRS engine, Lambda ARM64 cross-compile)
- **Node.js**: `20 LTS+` & `pnpm` (React + Vite + Tailwind frontend)
- **Docker** (optional for DynamoDB Local integration tests) or **AWS CLI v2** + **Terraform / AWS SAM** for cloud deployment
- **Cloudflare account** with custom domain DNS managed on Cloudflare + R2 bucket (`flash-go-media`) + Workers AI API token
- **AWS account** (`ap-southeast-1`) with `$1` AWS Budget alert configured

---

## 2. Local Development Runbook

1. **Start local DynamoDB (for repository & integration tests)**:
   ```bash
   docker run -d --name flashgo-ddb -p 8000:8000 amazon/dynamodb-local
   ```
2. **Run Go backend locally with dev JWT bypass (local-only flag)**:
   ```bash
   cd backend
   cp .env.example .env.local
   go run ./cmd/server
   # Serves http://localhost:8080/v1 (same chi router compiled into cmd/lambda)
   ```
3. **Run React frontend locally**:
   ```bash
   cd frontend
   pnpm install
   pnpm dev
   # Serves http://localhost:5173 proxying /v1 -> http://localhost:8080/v1
   ```
4. **Run verification gates**:
   ```bash
   cd backend && go vet ./... && go test -race ./...
   cd frontend && pnpm tsc --noEmit && pnpm test && pnpm build
   ```

---

## 3. Production Deployment (100% Always Free AWS + Cloudflare)

1. **AWS Infrastructure (`infra/`, region `ap-southeast-1`)**:
   - Provision DynamoDB table `flash-go` (Base `10/10`, `GSI1 8/8`, `GSI2 7/7` = `25 RCU / 25 WCU` max, TTL enabled on `ttl`).
   - Provision Cognito User Pool (Google OAuth IdP + Pre-Sign-Up allowlist trigger).
   - Store 32-byte AES-256-GCM master key and R2/Workers AI secrets in **SSM Parameter Store (Standard Tier)**.
   - Build & deploy Go Lambda (`GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build -tags lambda.norpc -o bootstrap ./cmd/lambda`) with Lambda Function URL (`AuthType: NONE` + `X-Origin-Verify` secret header from CloudFront).
   - Provision **AWS CloudFront** distribution (`api.<domain>`, ACM cert in `us-east-1`) pointing to Lambda Function URL; add CNAME in Cloudflare DNS.
   - Provision **AWS EventBridge Scheduler** daily cron targeting `cmd/maintenance` Lambda (30-day Trash purge + R2 orphan media cleanup).
2. **Cloudflare Infrastructure**:
   - Create R2 bucket `flash-go-media`, attach custom domain `media.<domain>`, configure 24-hour Lifecycle Rule on `exports/` prefix.
   - Connect repository `frontend/` to **Cloudflare Pages** (`app.<domain>`).

---

## 4. End-to-End Validation Scenarios

### Scenario A — Onboarding & Allowlist Gate (US1)
- Attempt Google sign-in with an email not on `ALLOWED_EMAILS` → verify clear rejection and zero DynamoDB profile created.
- Sign in with allowlisted email → complete Step 1 (`Minh`, `10 minutes`, `08:00`, `Asia/Ho_Chi_Minh`) and Step 2 (`English in Motion`) → verify redirect to Study Today with seeded cards ready.

### Scenario B — Preloaded Review Session, Pause/Resume & Undo (US2)
- Open browser DevTools Network tab on Study Today and click **Start review**.
- Verify a single `POST /v1/study/sessions` call loads the full card queue, FSRS interval previews, and media URLs; flip cards with `Space` and rate with `1`–`4` confirming `< 100ms` visual transition with zero blocking waits.
- Press `Ctrl+Z` → verify previous card returns and its FSRS state/review log reverts cleanly.
- Press `Esc` → click **Finish later** → reload browser → verify Study Today shows **Resume Study** at the exact next card index and completing the session displays **Session Complete** / **Caught Up**.

### Scenario C — Specialized Interactive Cards & Authoring (US4, US5)
- Author one note each of `Type Answer`, `Cloze`, `Image Occlusion`, and `Kanji Builder`.
- Verify `Listen and Type` highlights missing characters (`fluter` vs `flutter`), `Cloze` generates one card per gap with hint toggle, `Image Occlusion` generates one card per numbered callout pin, and `Kanji Builder` supports keys `1`–`8`, Undo/Reset, and `Kanji Correction` gloss comparison.

### Scenario D — Field & Template Studio + XSS Safety (US6)
- Add custom field `Memory cue` to `Bird vocabulary`, apply `Callout` block style, add template `Listen → Word`, and inspect `HTML / CSS` template code.
- Attempt to save `<script>alert(1)</script>` in `Front` HTML → verify script tag is stripped while valid `{{#Memory cue}}...{{/Memory cue}}` renders cleanly in Card Preview.

### Scenario E — CSV Import, ZIP Export & Trash Recovery (US7, US9)
- Import a CSV containing 1 duplicate row and 2 rows missing `Front`/`Back` → verify `Import Error` lists exact row numbers and **Skip 2 rows** imports remaining valid rows while skipping the duplicate.
- Export deck with **Include media in a ZIP file** → verify downloaded ZIP contains UTF-8 CSV plus all referenced R2 image/audio files.
- Move 3 notes to Trash → verify removal from study queue → open Settings → Trash → click **Restore** → verify linked cards and FSRS review history return intact.

### Scenario F — AI Assist Dual-Provider & Audio Capture (US8)
- Run **AI suggest** on `自転車` (`Kanji Builder`) with default Cloudflare Workers AI → pin 1 kanji → regenerate → verify pinned kanji persists → apply with Undo toast.
- Configure a personal Gemini API key in Settings → Account → verify key displays masked only (`AIza...`) → run **AI choices** on a Cloze gap → review `Cloze Multiple Choice` and verify `Cloze Choice Feedback` shows the distractor explanation.
- Search US/UK audio + record a 2-second mic clip in **Find audio** → verify waveform playback (`Loop`, `0.75×`) and persistence to R2.
