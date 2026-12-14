# Flash Go · implementation and review ledger

This ledger tracks the [82 tasks](../specs/001-flash-go-app/tasks.md) without silently checking off unverified work. **Local** means exercised on the development API, a browser, or an isolated emulator as noted. **Mock** means a controlled provider transport. **Review** marks an implementation that still needs a specific acceptance check, or a design/architecture deviation. Live credentials, production data, deployment, and billing were not used.

| Tasks | Implementation and evidence | Review boundary |
|---|---|---|
| T001–T005 | Go, React, infra and assets on the implementation branch. npm/pnpm lockfile, TypeScript strict configuration, ESLint, Go formatter/vet configuration. | Current Go dependencies were verified with Go 1.25. Auth uses an explicitly constrained JWT verifier backed by golang-jwt instead of keyfunc. |
| T006–T007 | Allowlisted SSM config, secret encryption and key hints; unit tests. | Use real SSM and key rotation only in an approved environment. |
| T008–T009 | DynamoDB Local tenant isolation, transactions, pagination, sparse-index projection; R2 private staging and exports with mocked S3 transport. | Warm read cache is revision-fenced; cold snapshot and live AWS/R2 capacity unverified. |
| T010–T011 | JWT issuer/client/token-family validation, revocation, origin authorization, Chi JSON responses, HTTP and ARM64 Lambda entry points. | Local and mock tests; live Cognito/CloudFront not checked. |
| T012–T014 | Field Notes palette, typography, assets, typed API, PKCE, navigation and sync. | Compare design frames in the UI review ledger; Cognito PKCE needs the real provider to verify redirects and tokens. |
| T015–T022 | Profile, two-step setup, seed decks and preset, device session, allowlist, optional email OTP, profile navigation. | Local onboarding and mocked allowlist/OTP coverage. Native email OTP is disabled by default and needs an eligible configured Cognito pool. |
| T023–T031 | [Anki 26.11 reference and FSRS-6](study-again.md), timed learning and eligible due/new queues, review prefetch, repeat-safe grading, keyboard controls, pause/resume and undo. Backend lifecycle checked against DynamoDB Local. | Queue state persists transactionally; not every read uses GSI2. Cross-region p95 and all design states are not verified. |
| T032–T037 | Deck CRUD, counts and forecast, archive/restore/trash; local and HTTP validation. | Large deck transitions commit the logical state first; a durable marker finishes the sparse queue index in bounded writes. Local DynamoDB confirmed 202 eligible cards → 0 on archive/trash → 202 on restore. |
| T038–T045 | Note browser/search, note types and editor, scoped upload, reconciliation and bulk changes. Cardgen and mocked R2 tests. | Browse uses the user partition, not a direct GSI1 query everywhere. Bulk changes now validate the whole selection and process up to 200 notes with resumable per-note transactions. Verify live R2 uploads. |
| T046–T052 | Specialized format validation, deterministic Cloze/Kanji/Occlusion cards, spelling diff, frontend editor/review components. | Check the exact prototype gestures/feedback, not just presence of components. |
| T053–T058 | Allowlisted HTML and scoped CSS, Mustache validation, field and template lifecycle, visual/code studio. Unit and contract validation. | See UI review for preview and interaction fidelity. |
| T059–T063 | CSV/TSV parser, mapped previews, row validation, duplicate handling, safe CSV and ZIP, resumable idempotent import batches, R2 streamed export, local download paths. | Production upload/download and capacity are not verified; 500 rows / 500 cards took about 1.45 s in DynamoDB Local; recheck timing on provisioned AWS before closing SC-005. |
| T064–T071 | Configurable Workers AI and Gemini adapters, validation, 429 handling, image/audio import, Cloze/Kanji assists and review. Provider transport mocked. | Planned older model IDs are configurable rather than assumed available. Live quotas, media catalogs and physical microphone behavior need verification. |
| T072–T077 | Progress, streaks, timeline, preset create/reschedule, Trash retention/restore and opt-in orphan media cleanup. Integration tests preserve FSRS through restoration. | Large reschedule manifests and request interruption/replay are covered in local tests, including a 210-card DynamoDB Local case. Live schedule deployment is not verified. |
| T078–T079 | Terraform source, local DynamoDB schema and repeatable ARM64 Lambda builds. GitHub Actions separates CI from protected manual deployment. | No Terraform apply or live protected production publish. Check the Actions run and provider validation before release. |
| T080 | Contract walker compares all 57 registered operations to OpenAPI, checks authentication, validates all 57 success schemas and 28 additional negative cases. | Media success paths use an injected tenant-scoped store and deterministic providers; the R2 adapter also has transport tests. No live bucket was tested. |
| T081–T082 | 20 Vitest checks and two Chromium browser journeys exercising portions of A–F, plus the [82-frame audit](ui-review.md). | The audit records 68 local and 14 fixture frame equivalents. This is not a 100% parity score. Live providers, physical mic and desktop Safari remain unverified. The core journey also runs on Firefox and WebKit through GitHub Actions. |

## Review priorities before release

1. Verify real provider redirects, token refresh, revocation, CORS, R2 object ownership, usage caps and both AI providers with dedicated accounts.
2. Compare the desktop layout and interactions against all 82 named frames; review different browser engines and keyboard-only flows.
3. Benchmark DynamoDB workload and study p95; identify read paths that should query projected keys before production use. Provider free offers are not hard cost ceilings.
4. Confirm GitHub CI on the implementation branch. Configure a protected production environment, review the plan, and explicitly approve any cloud deployment.

## Local dependency review

The production pnpm advisory check reported no known vulnerabilities. Go vulnerability analysis reported no reachable affected symbols; imported packages and required modules still had non-reachable advisories. These checks are a snapshot, not proof of full security.
