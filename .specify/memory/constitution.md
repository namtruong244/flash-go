# Flash Go Constitution

## Core Principles

### I. Always-Free Cloud Discipline (NON-NEGOTIABLE)
Every production infrastructure component MUST operate strictly within the permanent Always Free tiers of AWS and Cloudflare so monthly hosting cost remains $0 for personal vocabulary study.
- Production compute MUST use AWS Lambda (ARM64) exposed via Lambda Function URLs behind AWS CloudFront (1 TB egress / 10M HTTP requests per month Always Free) and Cloudflare DNS; paid API Gateway stages MUST NOT be required.
- Persistent structured data MUST use AWS DynamoDB within the Always Free allowance (25 GB storage, 25 Provisioned RCU / 25 Provisioned WCU) in `ap-southeast-1`, designed with Single-Table access patterns that avoid full-table scans on hot paths.
- Binary media (images, audio, export archives) MUST be stored in Cloudflare R2 (10 GB storage, $0 egress) and served via custom domain caching or S3-compatible presigned URLs; AWS S3 MUST NOT be used for permanent user media storage.
- Authentication MUST use AWS Cognito within its Always Free tier (10,000 MAU) with optional personal email allowlisting via Pre-Sign-Up trigger; scheduled maintenance (30-day Trash purge, daily reminders) MUST use AWS EventBridge Scheduler (14M invocations/month Always Free).
- AI assistance MUST support Cloudflare Workers AI (10,000 Neurons/day Always Free) as the default zero-cost provider and allow optional user-supplied Gemini API keys (BYOK) without requiring paid server-side LLM subscriptions.
- Any dependency or architectural addition that introduces mandatory recurring cloud spend MUST be rejected unless the constitution is explicitly amended.

### II. API-First Dual-Client Contract
All domain logic, FSRS scheduling calculations, authorization checks, and data persistence MUST live behind a versioned, OpenAPI-documented REST JSON API (`/v1/...`) that serves both the Desktop Web App and future native Mobile Apps equally.
- Authentication MUST use stateless Cognito JWT Bearer tokens (`Authorization: Bearer <token>`) so web and mobile clients share identical auth semantics without browser-only cookie coupling.
- Every endpoint MUST define explicit request/response schemas, cursor-based pagination where collections can grow unbounded, and structured error payloads (`code`, `message`, `details`).
- Breaking changes to `/v1/` schemas MUST NOT be merged without versioning or backward-compatible field deprecation.

### III. Field Notes Design Fidelity
The web user interface MUST faithfully implement the 82-screen *Field Notes* design system in `design/flash-go.pen` and `design/flash-go-assets/`, preserving its botanical palette (`#E4ECE4` sage canvas, `#FFFEF8` warm paper with subtle fibre texture, `#182F29` forest ink, `#D4F18A` lime accent, `#F5C590`/`#98462F` feedback tones), folder-tab card motif, `Poppins` / `Noto Sans JP` / `IBM Plex Mono` typography, and English-only copy.
- Intentional deviations from `design/flash-go.pen` MUST be explicitly documented in specifications; specifically, the horizontal answer-hiding drag slider (`Slide left to hide the answer`) on Review screens is intentionally omitted so card imagery acts purely as a question prompt or contextual hint while card flips use `Show answer`, `Back to question`, and keyboard shortcuts (`Space`).
- The web application targets Desktop-first viewports (`1280px–1440px+`); mobile phone study will be served by a dedicated native app consuming the same `/v1/` API.

### IV. Deterministic FSRS & Low-Latency Study Sessions
Spaced-repetition scheduling MUST implement the standard FSRS algorithm deterministically on the backend (using `go-fsrs`) so card intervals, stability, difficulty, and review logs remain consistent across web and future mobile clients.
- Starting or resuming a study session MUST prefetch the complete ordered session payload (card content, note fields, templates, precomputed FSRS next-interval previews for all 4 ratings, and media URLs) in a single initial round-trip so card-to-card review transitions execute locally with zero blocking network wait.
- Rating submissions MUST be idempotent (keyed by client-generated review event ID) and persist incrementally so pausing, closing the browser, or switching devices never loses completed ratings.
- Keyboard-first review navigation (`Space`, `1`–`4`, `R`, `Ctrl+Z`, `B`, `Esc`, `1`–`8`) MUST remain responsive throughout active study sessions.

### V. User Data Ownership & Safe Recovery
Users own their vocabulary data, media, and review history completely and MUST be protected against accidental data loss.
- Deleting decks or notes MUST default to a soft-delete Trash state retained for 30 days; restoring from Trash MUST recover all linked cards and their complete FSRS scheduling history intact.
- Users MUST be able to import notes via CSV/TSV with column mapping, duplicate detection, and row-level validation, and export individual decks (CSV + optional media ZIP) or a complete account backup archive at any time.
- Custom HTML/CSS card templates MUST be rendered safely with strict HTML sanitization and CSS scoping so user-authored templates cannot execute arbitrary scripts (XSS) or corrupt the surrounding application shell.

### VI. Testable Go + React Engineering
Codebases MUST remain modular, statically typed, and verified by automated tests across critical domain boundaries.
- Backend services MUST be written in Go with clean separation between HTTP transport (`chi`), domain/scheduling logic (`go-fsrs`, template validation, CSV/ZIP codecs), and AWS/Cloudflare storage adapters (`aws-sdk-go-v2`), enabling fast unit tests without live cloud calls.
- Frontend applications MUST be written in React + TypeScript + Vite + Tailwind CSS, using generated or strictly typed API client contracts derived from `contracts/openapi.yaml`.
- Core algorithms (FSRS state transitions, type-answer character diffing, Cloze gap parsing, Kanji tile validation, CSV mapping/deduplication, and DynamoDB key generation) MUST have deterministic unit tests; API handlers MUST have contract/integration tests against local DynamoDB/in-memory doubles before release.

## Infrastructure & Security Constraints

- **Primary Region**: AWS resources (`Lambda`, `DynamoDB`, `Cognito`, `EventBridge`) MUST deploy to `ap-southeast-1` (Singapore) to minimize latency from Vietnam while remaining within Always Free bounds.
- **Zero-Trust Authorization**: Every DynamoDB partition key MUST be scoped to the authenticated `userId` (`PK = USER#<userId>`). Cross-tenant reads or writes MUST be structurally impossible at the repository layer.
- **Secret Hygiene**: BYOK Gemini API keys stored for AI Assist MUST be encrypted at rest using application-level AEAD encryption (AES-256-GCM with secret key stored in Lambda environment / SSM Parameter Store Standard tier — Always Free) and MUST NEVER be returned in plaintext after save.
- **Cost Guardrails**: AWS Budgets MUST be configured with a $1/month alert threshold, and DynamoDB tables MUST use provisioned capacity capped at `<= 25 RCU` / `<= 25 WCU` combined across base table and GSIs so free-tier caps cannot be silently exceeded.
- **Media Upload Safety**: Media uploads MUST enforce MIME type validation (JPEG/PNG/WebP/GIF for images; MP3/WAV/OGG/WebM/M4A for audio) and strict file-size caps (5 MB/image, 5 MB/audio) via R2 presigned upload constraints.

## Development Workflow & Quality Gates

- **Spec-Driven Delivery**: Every feature phase MUST trace directly to `specs/<feature>/spec.md`, `plan.md`, `data-model.md`, `contracts/openapi.yaml`, and `tasks.md`.
- **Phased Incremental Releases**: Full 82-screen scope MUST be delivered in independently testable vertical phases (MVP Core Study & Decks → Rich Note Types & Editors → Field/Template Studio & Import/Export → AI Assist & Media Search → Progress Analytics, Settings, Trash & Full Backup).
- **Mandatory Verification Gates**: Before completing any implementation phase, `go test ./...`, `go vet ./...`, frontend TypeScript type-check (`tsc --noEmit`), production build (`vite build`), and OpenAPI contract validation MUST pass with zero errors.
- **Design Review**: UI screens implemented in each phase MUST be visually checked against their corresponding frames in `design/flash-go.pen`.

## Governance

This Constitution supersedes ad-hoc implementation choices and governs all specification, planning, task generation, and coding work in the Flash Go repository.
- **Amendments**: Any change to a Core Principle or Always-Free constraint requires a documented amendment to `.specify/memory/constitution.md`, an incremented semantic version, an updated `Last Amended` date, and a compliance check across active specs and plans.
- **Versioning Policy**:
  - `MAJOR`: Removal or backward-incompatible redefinition of a core principle or cost constraint.
  - `MINOR`: Addition of a new principle/section or material expansion of governance requirements.
  - `PATCH`: Clarifications, wording fixes, or non-semantic refinements.
- **Compliance Review**: Every `/speckit-plan` and `/speckit-analyze` run MUST explicitly validate conformance with all six Core Principles before implementation proceeds.

**Version**: 1.0.0 | **Ratified**: 2026-12-13 | **Last Amended**: 2026-12-13
