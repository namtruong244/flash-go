# Implementation Plan: Flash Go Personal Vocabulary Flashcard Application

**Branch**: `001-flash-go-app` | **Date**: 2026-12-13 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-flash-go-app/spec.md`

## Summary

Flash Go is an 82-screen personal vocabulary flashcard web application built with the *Field Notes* editorial aesthetic (`design/flash-go.pen`), FSRS-5 spaced repetition, Anki-style 1-Note-to-N-Cards modeling, six interactive card formats (including Type Answer spelling diff, Cloze + Multiple Choice, Image Occlusion callout pins, and Kanji Builder), a Visual & Mustache HTML/CSS Template Studio, CSV/TSV Import & Media ZIP Export, Dual-Provider AI Assist (Cloudflare Workers AI + BYOK Gemini), and Progress Analytics with 30-day Trash recovery.

To run permanently at **$0/month** while providing a clean REST API shared with future native mobile apps, the system pairs a **React + TypeScript + Vite + Tailwind** desktop-first SPA on **Cloudflare Pages** with a **Go (ARM64) AWS Lambda** backend behind **AWS CloudFront + Lambda Function URL**, **AWS DynamoDB** Single-Table storage (`25 RCU / 25 WCU` cap in `ap-southeast-1`), **Cloudflare R2** zero-egress media storage, **AWS Cognito** JWT auth, and **AWS EventBridge Scheduler** daily maintenance.

## Technical Context

**Language/Version**: Backend Go `1.23+` (`linux/arm64` Lambda + local HTTP dev); Frontend TypeScript `5.6+` / React `19` / Vite `6` / Tailwind CSS `4`

**Primary Dependencies**:
- *Backend*: `github.com/go-chi/chi/v5`, `github.com/awslabs/aws-lambda-go-api-proxy/chi`, `github.com/aws/aws-sdk-go-v2` (DynamoDB, S3/R2, SSM, Cognito), `github.com/open-spaced-repetition/go-fsrs`, `github.com/oklog/ulid/v2`, `github.com/microcosm-cc/bluemonday`, `github.com/MicahParks/keyfunc/v3` (Cognito JWKS)
- *Frontend*: `react`, `react-router-dom`, `@tanstack/react-query`, `lucide-react`, `@dnd-kit/core` + `@dnd-kit/sortable` (layout & field drag-and-drop), `dompurify`, `tailwindcss`

**Storage**: AWS DynamoDB Single-Table (`flash-go`, `ap-southeast-1`, Provisioned `10/10` Base + `8/8` GSI1 + `7/7` GSI2 = `25 RCU / 25 WCU`, 25 GB Always Free); Cloudflare R2 (`flash-go-media`, 10 GB, $0 egress, `media.<domain>`)

**Testing**: Backend `go test -race ./...` (unit tests for FSRS, diffing, Cloze/Kanji/Mustache/CSV codecs, DynamoDB repo tests against DynamoDB Local, HTTP handler contract tests); Frontend `vitest` + `@testing-library/react` + Playwright visual/E2E smoke checks

**Target Platform**: Desktop Web (`1280px–1440px+` modern Chrome/Safari/Edge/Firefox) + Stateless OpenAPI 3.1 REST Backend for future native iOS/Android Mobile Apps

**Project Type**: Full-stack Web Application + Dual-Client REST API + Infrastructure-as-Code (`backend/`, `frontend/`, `infra/`)

**Performance Goals**:
- Review card flip & next-card transition: `< 100ms` local render (zero blocking network wait via session prefetch)
- Session prefetch (`POST /v1/study/sessions` for 20–50 cards): `< 400ms` p95 from Vietnam to `ap-southeast-1`
- CSV import (500 rows): `< 10s` end-to-end; AI distractor generation: `< 5s` p95

**Constraints**:
- Strict **$0/month Always Free** cloud footprint (no API Gateway, no S3 media storage, no SES recurring cost, DynamoDB provisioned <= `25 RCU / 25 WCU` combined)
- English-only UI; desktop-first layout; horizontal review drag slider (`Slide left to hide the answer`) intentionally omitted
- Online web app with full session prefetch (no full offline IndexedDB sync engine in v1)

**Scale/Scope**: 82 designed screens across 11 pages in `design/flash-go.pen`; personal-scale workload (up to 10,000 cards, 500 reviews/day, 5 GB media) with multi-user-ready `USER#<userId>` isolation

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Pre-Research Gate | Post-Phase-1 Gate | Verification Evidence |
|---|---|---|---|
| **I. Always-Free Cloud Discipline** | PASS | PASS | CloudFront + Lambda Function URL (no API Gateway); DynamoDB Single-Table capped at exact `25 RCU / 25 WCU`; Cloudflare R2 media ($0 egress); Cognito 10k MAU; EventBridge 14M/mo; Workers AI 10k Neurons/day + BYOK Gemini; SSM Standard tier for AES-GCM key. See [research.md](./research.md) R1–R6. |
| **II. API-First Dual-Client Contract** | PASS | PASS | Complete `/v1/` OpenAPI 3.1 contract in [contracts/openapi.yaml](./contracts/openapi.yaml) with Cognito Bearer JWT auth, cursor pagination, and structured `ErrorResponse`, serving both Web SPA and future Mobile Apps identically. |
| **III. Field Notes Design Fidelity** | PASS | PASS | All 82 screens traced in [spec.md](./spec.md); botanical palette, fonts (`Poppins`, `Noto Sans JP`, `IBM Plex Mono`), folder-tab cards, `design/flash-go-assets/field-page.glsl` cached paper tile, English-only copy, and documented omission of horizontal drag slider. |
| **IV. Deterministic FSRS & Low-Latency Study** | PASS | PASS | `go-fsrs` on backend; `POST /v1/study/sessions` prefetches complete card bundle + 4-grade interval previews + `media.<domain>` URLs; idempotent `reviewEventId` transaction + `Ctrl+Z` undo. See [research.md](./research.md) R3. |
| **V. User Data Ownership & Safe Recovery** | PASS | PASS | 30-day Trash soft-delete with intact FSRS restore (`GSI1` Trash index + EventBridge day-30 sweep + day-32 DynamoDB TTL safety net); CSV/TSV import; Deck ZIP & full Account Backup ZIP via R2 temporary exports; `bluemonday` + `DOMPurify` + Shadow DOM template sandboxing. |
| **VI. Testable Go + React Engineering** | PASS | PASS | Clean hexagonal Go layout (`internal/domain`, `internal/service`, `internal/store`, `internal/httpapi`, `internal/ai`) + React TypeScript strict typing + unit/integration/contract test gates in [quickstart.md](./quickstart.md). |

**Result**: ALL 6 CONSTITUTION GATES PASS — Zero violations.

## Project Structure

### Documentation (this feature)

```text
specs/001-flash-go-app/
├── plan.md              # This file
├── research.md          # Phase 0 architecture & Always-Free decisions
├── data-model.md        # Phase 1 canonical entities & DynamoDB Single-Table schema
├── quickstart.md        # Phase 1 local setup, deployment & E2E validation scenarios
├── contracts/
│   └── openapi.yaml     # Phase 1 OpenAPI 3.1 REST API contract (Web + Mobile)
├── checklists/
│   └── requirements.md  # Spec quality validation checklist
└── tasks.md             # Phase 2 dependency-ordered implementation tasks
```

### Source Code (repository root)

```text
backend/
├── cmd/
│   ├── lambda/main.go          # AWS Lambda Function URL entrypoint (chi proxy)
│   ├── server/main.go          # Local HTTP development server (:8080)
│   ├── maintenance/main.go     # EventBridge daily cron (30-day Trash purge + R2 GC)
│   └── presignup/main.go       # Cognito Pre-Sign-Up allowlist Lambda trigger
├── internal/
│   ├── config/                 # Env & SSM Parameter Store loader
│   ├── domain/                 # Canonical entities, validation rules, error types
│   ├── fsrs/                   # go-fsrs wrapper, interval previews, dot-scale & rescheduler
│   ├── cardgen/                # 1-Note -> N-Cards reconciler, Cloze/IO/Kanji/TypeAnswer codecs
│   ├── template/               # Mustache validator/renderer + bluemonday HTML/CSS sanitizer
│   ├── csvio/                  # CSV/TSV parser, column mapper, duplicate detector, ZIP builder
│   ├── crypto/                 # AES-256-GCM BYOK Gemini key encryption/masking
│   ├── store/
│   │   ├── ddb/                # DynamoDB Single-Table repository & TransactWriteItems
│   │   └── r2/                 # Cloudflare R2 S3-compatible presign, copy, delete, ZIP upload
│   ├── ai/                     # Provider interface: Cloudflare Workers AI + Gemini BYOK
│   ├── discovery/              # Free stock image search (Pexels/Unsplash) & EN/JP audio lookup
│   ├── auth/                   # Cognito JWKS verifier, device session check, email OTP adapter
│   ├── service/                # Application use-cases (onboarding, study, decks, notes, progress, settings)
│   └── httpapi/                # chi router, middleware (CORS, X-Origin-Verify, auth), handlers
└── tests/
    ├── unit/                   # Domain, FSRS, diff, Cloze/Kanji/Mustache/CSV tests
    ├── integration/            # DynamoDB Local repository & transaction tests
    └── contract/               # OpenAPI schema compliance tests

frontend/
├── public/
│   └── assets/                 # Copied logo & paper texture assets from design/flash-go-assets/
├── src/
│   ├── app/                    # Router, AuthProvider (Cognito PKCE), QueryClient, AppShell
│   ├── design-system/          # Field Notes tokens, paper shader tile, FolderCard, modals, toasts
│   ├── api/                    # Typed OpenAPI client, auth header injector, media preload helper
│   ├── features/
│   │   ├── onboarding/         # Page 00: Welcome, Email Code, Expired Code, Study Plan, First Deck
│   │   ├── study/              # Page 01 & 06 & 07: Today, Session Options, Paused, Complete, Caught Up, Resume, Review Runner (all card types + Kanji)
│   │   ├── decks/              # Page 02: Deck Library, Details, Empty, Create, Manage, Options, Archived, Import/Export modals
│   │   ├── notes/              # Page 03 & 04: Note Browser, Search preview, Bulk edit, Note Types, all 5 specialized Editors
│   │   ├── studio/             # Page 05: Add/Manage/Remove Field, Block Style, Add Template, HTML/CSS Template Code, Card Preview
│   │   ├── ai-assist/          # Page 04b: AI Image Search, AI Kanji Distractors, AI Cloze Choices, English Audio Search + Mic Recorder
│   │   ├── progress/           # Page 08: Progress, Review History, Upcoming Reviews, Difficult Cards, Card Timeline
│   │   └── settings/           # Page 09: Study Prefs, FSRS Scheduling, New Preset, Account, Shortcuts, Trash, Profile Menu
│   └── lib/                    # Keyboard shortcut hooks, character diffing, Mustache preview, Web Audio waveform
└── tests/
    ├── unit/                   # Component, diff, Mustache, keyboard shortcut tests
    └── e2e/                    # Playwright flows matching quickstart.md scenarios

infra/
├── terraform/
│   ├── main.tf                 # Provider config (aws ap-southeast-1 + us-east-1 ACM + cloudflare)
│   ├── dynamodb.tf             # flash-go Single-Table (10/10 + GSI1 8/8 + GSI2 7/7 = 25 RCU/WCU)
│   ├── cognito.tf              # User Pool, Google IdP, Pre-Sign-Up allowlist trigger
│   ├── lambda_cloudfront.tf    # Go ARM64 Lambda, Function URL, CloudFront api.<domain>, EventBridge cron
│   ├── cloudflare.tf           # R2 bucket + exports/ 24h lifecycle, Pages project, DNS records
│   └── budgets.tf              # $1/month AWS Budget alarm
└── scripts/
    └── build-lambdas.sh        # Reproducible linux/arm64 Go build script
```

**Structure Decision**: A three-folder monorepo (`backend/`, `frontend/`, `infra/`) cleanly separates the Go AWS Lambda API (shared with future native mobile apps), the React Desktop Web SPA on Cloudflare Pages, and Always-Free Infrastructure-as-Code, matching the exact separation mandated by Constitution Principles I, II, and VI.

## Complexity Tracking

No Constitution violations exist; no exceptions require justification.
