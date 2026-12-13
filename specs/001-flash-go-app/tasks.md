---

description: "Dependency-ordered, independently testable implementation tasks covering all 82 Flash Go screens across 9 User Stories"
---

# Tasks: Flash Go Personal Vocabulary Flashcard Application

**Input**: Design documents from `specs/001-flash-go-app/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/openapi.yaml](./contracts/openapi.yaml), [quickstart.md](./quickstart.md)

**Tests**: Included per Constitution Principle VI (deterministic unit tests for FSRS, diffing, Cloze/Kanji/Mustache/CSV codecs, DynamoDB Local repository tests, and OpenAPI contract checks).

**Organization**: Tasks are grouped into Setup, Foundational, 9 User Story phases (US1–US9 in priority order matching [spec.md](./spec.md)), and Final Polish & IaC Deployment.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Maps to User Story in [spec.md](./spec.md) (`[US1]`–`[US9]`)
- All constrained field citations explicitly reference `data-model.md` using exact `Entity.field` identifiers.

---

## Phase 1: Setup (Shared Project & Design System Initialization)

**Purpose**: Initialize the `backend/`, `frontend/`, and `infra/` monorepo scaffolding, copy Field Notes assets, and configure linters and build scripts.

- [ ] T001 Create monorepo directory layout (`backend/`, `frontend/`, `infra/terraform/`, `infra/scripts/`) per `plan.md`
- [ ] T002 [P] Initialize Go module (`go 1.23+`) with `chi`, `aws-lambda-go-api-proxy`, `aws-sdk-go-v2`, `go-fsrs`, `ulid`, `bluemonday`, and `keyfunc/v3` in `backend/go.mod`
- [ ] T003 [P] Initialize React 19 + TypeScript + Vite + Tailwind CSS 4 workspace with `react-router-dom`, `@tanstack/react-query`, `@dnd-kit/core`, `lucide-react`, `dompurify`, and `vitest` in `frontend/package.json`
- [ ] T004 [P] Copy brand logo (`flash-go-0ea6474f.png`), paper shader (`field-page.glsl`), and starter illustrations from `design/flash-go-assets/` to `frontend/public/assets/`
- [ ] T005 [P] Configure Go formatting/linting (`.golangci.yml`), frontend ESLint/Prettier/TypeScript strict config (`frontend/tsconfig.json`), and `.gitignore` (excluding `.env.local`, build artifacts, and `.agents/` secrets)

---

## Phase 2: Foundational (Blocking Infrastructure & Core Primitives)

**Purpose**: Establish shared DynamoDB repository primitives, R2 storage adapter, Cognito JWT middleware, Field Notes design system, and OpenAPI client foundation before any user story begins.

**⚠️ CRITICAL**: Complete all tasks in Phase 2 before starting User Stories.

- [ ] T006 Implement environment and AWS SSM Parameter Store config loader in `backend/internal/config/config.go`
- [ ] T007 [P] Implement AES-256-GCM encryption and hint-masking helper for personal API keys in `backend/internal/crypto/secretbox.go`
- [ ] T008 [P] Implement core DynamoDB Single-Table client, user-scoped key builders (`PK = USER#<userId>`, `GSI1`, sparse `GSI2`), and `TransactWriteItems` helpers in `backend/internal/store/ddb/client.go` and `backend/internal/store/ddb/keys.go`
- [ ] T009 [P] Implement Cloudflare R2 S3-compatible client (presigned PUT, object fetch, object delete, temporary ZIP upload) in `backend/internal/store/r2/client.go`
- [ ] T010 Implement Cognito RS256 JWKS verifier, `X-Origin-Verify` CloudFront guard, and per-device revocation check middleware in `backend/internal/auth/middleware.go` enforcing `DeviceSession.deviceSessionId`, `DeviceSession.clientType`, `DeviceSession.userAgent`, `DeviceSession.revoked`, `DeviceSession.lastSeenAt`, and `DeviceSession.ttl` per `data-model.md`
- [ ] T011 Implement shared HTTP router, structured `ErrorResponse` JSON encoder, request logging, and dual entrypoints in `backend/internal/httpapi/router.go`, `backend/cmd/lambda/main.go`, and `backend/cmd/server/main.go`
- [ ] T012 [P] Implement Field Notes design system tokens (`#E4ECE4`, `#FFFEF8`, `#182F29`, `#D4F18A`, `#F5C590`, `#98462F`), typography (`Poppins`, `Noto Sans JP`, `IBM Plex Mono`), cached offscreen `field-page.glsl` paper texture generator, `FolderCard`, modals, and toast primitives in `frontend/src/design-system/`
- [ ] T013 [P] Implement typed REST API client (matching `contracts/openapi.yaml`), Cognito PKCE auth provider, Bearer token interceptor, and media preloader utility in `frontend/src/api/client.ts` and `frontend/src/app/AuthProvider.tsx`
- [ ] T014 Implement global desktop AppShell top navigation bar (`Study`, `Decks`, `Progress`, live Sync status indicator, user avatar trigger) in `frontend/src/app/AppShell.tsx`

**Checkpoint**: Foundation ready — backend boots locally against DynamoDB Local and compiles for `linux/arm64` Lambda; frontend renders the Field Notes shell with Cognito auth wiring.

---

## Phase 3: User Story 1 - Account Onboarding & First Deck Setup (Priority: P1) 🎯 MVP

**Goal**: Deliver Google OAuth sign-in, optional personal email allowlisting, optional Email OTP 6-digit flow, 2-step study plan & starter deck onboarding, and Profile Menu sign-out (`6 screens`: `00 · Welcome`, `Email Code`, `Expired Code`, `First Study Plan`, `First Deck`, `09 · Profile Menu`).

**Independent Test**: Sign in as an allowlisted new learner, verify non-allowlisted email is rejected, complete Study Plan + First Deck (`English in Motion` or `Everyday Japanese`), verify seeded starter cards appear, and verify sign-out via Profile Menu.

- [ ] T015 [P] [US1] Define `UserAccount` and `DeviceSession` models and validators in `backend/internal/domain/user.go` enforcing `UserAccount.userId`, `UserAccount.email`, `UserAccount.displayName`, `UserAccount.avatarMediaId`, `UserAccount.onboardingCompleted`, `UserAccount.dailyGoalMinutes`, `UserAccount.reminderTime`, `UserAccount.reminderEnabled`, `UserAccount.timezone`, `UserAccount.interfaceLanguage`, `UserAccount.autoPlayAudio`, `UserAccount.showKeyboardHints`, `UserAccount.aiProvider`, `UserAccount.encryptedGeminiKey`, `UserAccount.geminiKeyHint`, and `UserAccount.lastSyncedAt` per `data-model.md`
- [ ] T016 [P] [US1] Implement Cognito Pre-Sign-Up allowlist trigger (`ALLOWED_EMAILS`) in `backend/cmd/presignup/main.go`
- [ ] T017 [US1] Implement `UserAccount` and `DeviceSession` DynamoDB repository in `backend/internal/store/ddb/user_repo.go`
- [ ] T018 [US1] Implement onboarding service (default `"Everyday"` `FSRSPreset` seeding, 6 built-in `NoteType` seeds, curated starter decks `English in Motion` and `Everyday Japanese`, optional Email OTP challenge adapter) in `backend/internal/service/onboarding_service.go`
- [ ] T019 [US1] Implement `/v1/me`, `/v1/onboarding/study-plan`, `/v1/onboarding/first-deck`, `/v1/auth/email-otp/*`, and `/v1/auth/sessions/*` HTTP handlers in `backend/internal/httpapi/auth_handlers.go`
- [ ] T020 [P] [US1] Build Page `00` onboarding screens (`Welcome`, `Email Code`, `Expired Code`, `First Study Plan`, `First Deck`) in `frontend/src/features/onboarding/`
- [ ] T021 [P] [US1] Build `09 · Profile Menu` popover (Account, Study preferences, Keyboard shortcuts, Sign out) in `frontend/src/features/settings/ProfileMenu.tsx`
- [ ] T022 [US1] Add unit and handler contract tests for allowlist rejection, onboarding validation, and OTP expiry in `backend/tests/unit/onboarding_test.go`

**Checkpoint**: US1 complete — learners can authenticate, pass allowlist checks, complete onboarding, and start with a seeded deck.

---

## Phase 4: User Story 2 - Daily Study Dashboard & Core Flashcard Review (Priority: P1) 🎯 MVP

**Goal**: Deliver Study Today dashboard, Session Options, Preloaded Review Session runner (without horizontal drag slider — images as prompts/hints only), FSRS-5 scheduling via `go-fsrs`, idempotent rating submission, `Ctrl+Z` undo, Pause/Resume, Session Complete, and Caught Up (`14 screens`: Page `01` x6 + Page `06` core x8).

**Independent Test**: Start a preloaded session on a deck with Basic, Reversed, Optional Reversed, and Photo Recall cards, verify zero-wait local card flips (`Space`) and FSRS ratings (`1`–`4`), undo via `Ctrl+Z`, bookmark (`B`), pause (`Esc`) and resume from card N, and complete to view Session Complete and Caught Up.

- [ ] T023 [P] [US2] Define `Card`, `StudySession`, `ReviewLog`, and `DailyStats` models and validators in `backend/internal/domain/study.go` enforcing `Card.cardId`, `Card.noteId`, `Card.deckId`, `Card.noteTypeId`, `Card.templateId`, `Card.cardKey`, `Card.ordinal`, `Card.suspended`, `Card.bookmarked`, `Card.status`, `Card.fsrs`, `Card.fsrs.state`, `Card.fsrs.due`, `Card.fsrs.stability`, `Card.fsrs.difficulty`, `Card.fsrs.elapsedDays`, `Card.fsrs.scheduledDays`, `Card.fsrs.reps`, `Card.fsrs.lapses`, `Card.fsrs.step`, `Card.fsrs.lastReview`, `StudySession.sessionId`, `StudySession.mode`, `StudySession.deckId`, `StudySession.status`, `StudySession.options`, `StudySession.options.reviewLimit`, `StudySession.options.newLimit`, `StudySession.options.order`, `StudySession.options.autoPlayAudio`, `StudySession.cardIds`, `StudySession.currentIndex`, `StudySession.reviewedCount`, `StudySession.studyTimeMs`, `StudySession.ratingCounts`, `StudySession.againCardIds`, `StudySession.lastReviewEventId`, `StudySession.ttl`, `ReviewLog.reviewEventId`, `ReviewLog.sessionId`, `ReviewLog.cardId`, `ReviewLog.noteId`, `ReviewLog.deckId`, `ReviewLog.rating`, `ReviewLog.durationMs`, `ReviewLog.cardLabel`, `ReviewLog.prevFsrs`, `ReviewLog.nextFsrs`, `ReviewLog.intervalDays`, `ReviewLog.intervalLabel`, `ReviewLog.undone`, `ReviewLog.reviewedAt`, `ReviewLog.localDate`, `DailyStats.localDate`, `DailyStats.deckId`, `DailyStats.reviews`, `DailyStats.recalled`, `DailyStats.againCount`, and `DailyStats.studyTimeMs` per `data-model.md`
- [ ] T024 [P] [US2] Implement `go-fsrs` scheduling adapter (4-grade scheduling, next-interval label formatter, 15-dot interval scale mapper, relearning steps, and timezone day-boundary helper) in `backend/internal/fsrs/scheduler.go`
- [ ] T025 [US2] Implement DynamoDB study queue (`GSI2` DUE/NEW queries), session persistence, idempotent review `TransactWriteItems` (Card + ReviewLog + REVEVENT guard + StudySession + DailyStats), and undo transaction in `backend/internal/store/ddb/study_repo.go`
- [ ] T026 [US2] Implement study service (`GetTodayDashboard`, `StartPreloadedSession`, `ResumeSession`, `PauseSession`, `SubmitReview`, `UndoLastReview`, `ToggleBookmark`) in `backend/internal/service/study_service.go`
- [ ] T027 [US2] Implement `/v1/study/*` and `/v1/cards/{cardId}/bookmark` HTTP handlers in `backend/internal/httpapi/study_handlers.go`
- [ ] T028 [P] [US2] Build Study Dashboard views (`01 · Today`, `Session Options` modal, `Resume Study`, `Caught Up`, `Session Complete`) in `frontend/src/features/study/StudyDashboard.tsx` and `frontend/src/features/study/SessionComplete.tsx`
- [ ] T029 [P] [US2] Build preloaded Review Runner shell (`01 · Session Paused` modal, media preloader hook, keyboard shortcut controller `Space`/`1`–`4`/`R`/`Ctrl+Z`/`B`/`Esc`, FSRS 4-button rating bar with dot-timeline) in `frontend/src/features/study/ReviewRunner.tsx` and `frontend/src/lib/useReviewShortcuts.ts`
- [ ] T030 [US2] Build core Review Card renderers (`06 · Field Notes`, `Basic`, `Basic (and reversed)`, `Basic (optional reversed)`, `Photo Recall`, `Basic Question`, `Reverse Question`, `Forward Question` — omitting horizontal drag slider, rendering image strictly as prompt/hint) in `frontend/src/features/study/cards/BasicCardView.tsx`
- [ ] T031 [US2] Add deterministic unit tests for `go-fsrs` transitions, idempotent review deduplication, undo state restoration, and queue ordering in `backend/tests/unit/fsrs_study_test.go`

**Checkpoint**: US2 complete — core daily study loop is fast, preloaded, resumable, and FSRS-accurate.

---

## Phase 5: User Story 3 - Deck Library, Details & Lifecycle Management (Priority: P1) 🎯 MVP

**Goal**: Deliver Deck Library, Deck Details with 7-day upcoming bar chart and recently edited notes, Empty Deck, Create Deck, Manage Deck, Deck Options, Archive/Restore, and Trash soft-delete (`7 screens`: Page `02` core).

**Independent Test**: Create a new deck (see Empty Deck), configure its FSRS preset and default note type, rename it, archive & restore it via Archived Decks, verify Deck Details 7-day chart, and move a deck to Trash.

- [ ] T032 [P] [US3] Define `Deck` model and validators in `backend/internal/domain/deck.go` enforcing `Deck.deckId`, `Deck.name`, `Deck.coverMediaId`, `Deck.defaultNoteTypeId`, `Deck.fsrsPresetId`, `Deck.status`, `Deck.noteCount`, `Deck.cardCount`, `Deck.archivedAt`, `Deck.deletedAt`, `Deck.purgeAt`, and `Deck.ttl` per `data-model.md`
- [ ] T033 [US3] Implement Deck DynamoDB repository (CRUD, atomic `noteCount`/`cardCount` updates, cascade `GSI2` queue removal/restoration on archive/restore/trash) in `backend/internal/store/ddb/deck_repo.go`
- [ ] T034 [US3] Implement Deck service (list with due/new/estimated-minute counts, Deck Details with 3 recently edited notes and 7-day forecast from `GSI2`, archive/restore/soft-delete) in `backend/internal/service/deck_service.go`
- [ ] T035 [US3] Implement `/v1/decks*` HTTP handlers in `backend/internal/httpapi/deck_handlers.go`
- [ ] T036 [P] [US3] Build `02 · Deck Library`, `Create Deck` modal, and `Archived Decks` modal in `frontend/src/features/decks/DeckLibraryPage.tsx`
- [ ] T037 [P] [US3] Build `02 · Deck Details`, `Empty Deck`, `Manage Deck` modal, and `Deck Options` modal (including 7-day forecast bar chart) in `frontend/src/features/decks/DeckDetailPage.tsx`

**Checkpoint**: MVP Core Complete (US1 + US2 + US3) — full personal flashcard study cycle with decks, onboarding, and FSRS reviews works end-to-end.

---

## Phase 6: User Story 4 - Note Browser, Bulk Management & Core Note Creation (Priority: P2)

**Goal**: Deliver 1-Note-to-N-Cards authoring, Note Browser with search/filter/sort/preview, bulk edit & soft-delete, Note Types catalog, Create Note Type, and Custom Note Editor (`10 screens`: Page `03` x9 + `04 · Custom Note Editor`).

**Independent Test**: Create a custom Note Type, create a multi-card note (with image/audio uploads to R2), verify `"Note saved. N cards updated."`, search and preview notes in Note Browser, bulk-tag/suspend 3 notes, and soft-delete with Trash dialog confirmation.

- [ ] T038 [P] [US4] Define `NoteType`, `FieldDefinition`, `CardTemplate`, `LayoutBlock`, `Note`, and `MediaAsset` models and validators in `backend/internal/domain/note.go` and `backend/internal/domain/media.go` enforcing `NoteType.noteTypeId`, `NoteType.name`, `NoteType.kind`, `NoteType.isBuiltIn`, `NoteType.fields`, `NoteType.templates`, `FieldDefinition.fieldId`, `FieldDefinition.name`, `FieldDefinition.type`, `FieldDefinition.required`, `FieldDefinition.hideWhenEmpty`, `FieldDefinition.order`, `CardTemplate.templateId`, `CardTemplate.name`, `CardTemplate.frontBlocks`, `CardTemplate.backBlocks`, `CardTemplate.frontHtml`, `CardTemplate.backHtml`, `CardTemplate.css`, `CardTemplate.useCustomHtml`, `CardTemplate.typeAnswerFieldId`, `CardTemplate.optionalReverseFlagFieldId`, `LayoutBlock.fieldId`, `LayoutBlock.style`, `LayoutBlock.fontFamily`, `LayoutBlock.fontSizePx`, `LayoutBlock.backgroundToken`, `Note.noteId`, `Note.deckId`, `Note.noteTypeId`, `Note.fields`, `Note.tags`, `Note.primaryText`, `Note.secondaryText`, `Note.searchText`, `Note.mediaIds`, `Note.status`, `Note.deletedAt`, `Note.purgeAt`, `Note.ttl`, `MediaAsset.mediaId`, `MediaAsset.kind`, `MediaAsset.mimeType`, `MediaAsset.sizeBytes`, `MediaAsset.filename`, `MediaAsset.r2Key`, `MediaAsset.publicUrl`, `MediaAsset.source`, `MediaAsset.audioMeta`, `MediaAsset.cropMeta`, and `MediaAsset.refCount` per `data-model.md`
- [ ] T039 [US4] Implement 1-Note-to-N-Cards reconciler (syncing cards by deterministic `Card.cardKey` while preserving existing FSRS state on edits) in `backend/internal/cardgen/reconciler.go`
- [ ] T040 [US4] Implement Note, NoteType, and MediaAsset DynamoDB repositories (including `GSI1` Note Browser queries, bulk move/tag/suspend/soft-delete, and `MediaAsset.refCount` accounting) in `backend/internal/store/ddb/note_repo.go` and `backend/internal/store/ddb/media_repo.go`
- [ ] T041 [US4] Implement Note, NoteType, and Media presign/complete services and `/v1/notes*`, `/v1/note-types`, `/v1/media/presign`, `/v1/media/{id}/complete` handlers in `backend/internal/service/note_service.go` and `backend/internal/httpapi/note_handlers.go`
- [ ] T042 [P] [US4] Build `03 · Note Browser`, `Search Notes` side-preview panel, `Edit Multiple Notes` modal, and `Delete Notes` confirmation modal in `frontend/src/features/notes/NoteBrowserPage.tsx`
- [ ] T043 [P] [US4] Build `03 · Choose Note Type`, `Note Types` table, and `Create Note Type` modal in `frontend/src/features/notes/NoteTypesPage.tsx`
- [ ] T044 [US4] Build `03 · New Note`, `Note Saved` toast, and `04 · Custom Note Editor` (with direct R2 image/audio upload and live Front/Back layout view) in `frontend/src/features/notes/NoteEditorPage.tsx`
- [ ] T045 [US4] Add unit tests for 1-Note-to-N-Cards reconciliation, search normalization, and media size/MIME validation in `backend/tests/unit/cardgen_test.go`

**Checkpoint**: US4 complete — learners can author, upload media for, search, bulk-edit, and manage notes across custom note types.

---

## Phase 7: User Story 5 - Interactive Study Modes & Specialized Note Editors (Priority: P2)

**Goal**: Deliver authoring editors and interactive review screens for `Type Answer`, `Cloze`, `Image Occlusion`, and `Kanji Builder` (`13 screens`: Page `04` x4 + Page `06` x6 + Page `07` x3).

**Independent Test**: Create and review one note of each specialized type, verifying spelling diff alignment (`fluter` vs `flutter`), Cloze multi-gap generation & hints, Image Occlusion numbered callout pins + Hide other labels, and Kanji Builder tray (`1`–`8`, Undo/Reset) + Kanji Answer/Correction screens.

- [ ] T046 [P] [US5] Implement specialized note config validators and card-key generators in `backend/internal/cardgen/specialized.go` enforcing `Note.clozeConfig`, `Note.clozeConfig.gaps`, `Note.occlusionConfig`, `Note.occlusionConfig.imageMediaId`, `Note.occlusionConfig.hideOtherLabels`, `Note.occlusionConfig.labels`, `Note.kanjiConfig`, `Note.kanjiConfig.targetWord`, `Note.kanjiConfig.distractors`, `Note.kanjiConfig.shuffleTiles`, and `Note.kanjiConfig.targetGlosses` per `data-model.md`
- [ ] T047 [P] [US5] Implement Type Answer character-level LCS spelling diff algorithm and unit tests in `frontend/src/lib/spellingDiff.ts` and `frontend/tests/unit/spellingDiff.test.ts`
- [ ] T048 [P] [US5] Build `04 · Custom Type Answer Editor` and review views (`06 · Listen and Type`, `Basic (type in the answer)`) in `frontend/src/features/notes/editors/TypeAnswerEditor.tsx` and `frontend/src/features/study/cards/TypeAnswerCardView.tsx`
- [ ] T049 [P] [US5] Build `04 · Custom Cloze Editor` (text selection -> Add gap, per-gap hints) and review views (`06 · Cloze Question`, `Cloze`) in `frontend/src/features/notes/editors/ClozeEditor.tsx` and `frontend/src/features/study/cards/ClozeCardView.tsx`
- [ ] T050 [P] [US5] Build `04 · Custom Image Occlusion Editor` (draggable pin anchor + badge coordinates, `Hide other labels` toggle) and review views (`06 · Masked Image`, `Image Occlusion` callout pins with SVG leader lines) in `frontend/src/features/notes/editors/ImageOcclusionEditor.tsx` and `frontend/src/features/study/cards/ImageOcclusionCardView.tsx`
- [ ] T051 [P] [US5] Build `04 · Custom Kanji Builder Editor` and Page `07` review views (`Kanji Builder` Genkouyoushi slots + 8-tile tray with keys `1`–`8`, Undo/Reset; `Kanji Answer`; `Kanji Correction` with gloss diff) in `frontend/src/features/notes/editors/KanjiBuilderEditor.tsx` and `frontend/src/features/study/cards/KanjiBuilderCardView.tsx`
- [ ] T052 [US5] Add backend unit tests for Cloze per-gap card generation, Image Occlusion per-label card generation, and Kanji Builder validation in `backend/tests/unit/specialized_cards_test.go`

**Checkpoint**: US5 complete — all 6 card types are authorable and reviewable end-to-end.

---

## Phase 8: User Story 6 - Custom Field Management & Card Template Studio (Priority: P3)

**Goal**: Deliver schema editing (Add/Manage/Remove custom fields), visual drag-and-drop Card Layout blocks, Block Style appearance customization, Add Template, sanitized Mustache HTML/CSS Template Code editor, and Card Preview (`7 screens`: Page `05` x7).

**Independent Test**: Add a custom `Memory cue` field, style its block as Callout, add a `Listen -> Word` template, edit HTML/CSS code verifying missing-field diagnostics and XSS stripping, preview both card sides, and delete a field with data-loss confirmation.

- [ ] T053 [P] [US6] Implement Mustache template parser, missing-field diagnostic checker, and `bluemonday` HTML + scoped CSS sanitizer in `backend/internal/template/engine.go`
- [ ] T054 [US6] Implement field lifecycle (add/reorder/delete with usage counts and note cleanup) and template CRUD handlers (`/v1/note-types/{id}/fields*`, `/v1/note-types/{id}/templates*`) in `backend/internal/service/notetype_service.go` and `backend/internal/httpapi/notetype_handlers.go`
- [ ] T055 [P] [US6] Build `05 · Add Field`, `Manage Fields` (drag reorder + field settings), and `Remove Field` confirmation modal in `frontend/src/features/studio/ManageFieldsPage.tsx`
- [ ] T056 [P] [US6] Build visual drag-and-drop Card Layout panel, `05 · Block Style` (`Field appearance` modal), `05 · Add Template` modal, and `05 · Card Preview` interactive modal in `frontend/src/features/studio/CardLayoutStudio.tsx`
- [ ] T057 [P] [US6] Build `05 · Template Code` (`Front`/`Back`/`CSS` tabs, `Insert field`, live validation badge, `DOMPurify` + Shadow DOM isolated live preview, `Preview both sides`) in `frontend/src/features/studio/TemplateCodePage.tsx`
- [ ] T058 [US6] Add unit tests for Mustache conditionals (`{{#Field}}`), missing-field detection, and XSS payload stripping in `backend/tests/unit/template_test.go`

**Checkpoint**: US6 complete — learners have full Anki-style schema and template studio customization safely sandboxed.

---

## Phase 9: User Story 7 - CSV/TSV Import, Deck Export & Full Account Backup (Priority: P3)

**Goal**: Deliver guided CSV/TSV import (file upload, column mapping, duplicate detection, row-level required-field error recovery), Deck Export (UTF-8 CSV or media ZIP), and full Account Backup ZIP via R2 (`5 screens` in Page `02` + Account Backup action).

**Independent Test**: Import CSV with duplicates and missing required fields (verifying Import Error + Skip N rows + Import Complete), export a media-backed deck as ZIP, and download a full account backup ZIP.

- [ ] T059 [P] [US7] Implement CSV/TSV delimiter auto-detection, header mapping suggestions, duplicate detection against deck `Note.primaryText`, and row-level required-field validator in `backend/internal/csvio/importer.go`
- [ ] T060 [P] [US7] Implement UTF-8 CSV serializer and streaming `archive/zip` builder writing Deck ZIP and Full Account Backup ZIP directly to R2 `exports/` prefix with signed download URL in `backend/internal/csvio/exporter.go`
- [ ] T061 [US7] Implement `/v1/imports/preview`, `/v1/imports/commit`, `/v1/decks/{deckId}/export`, and `/v1/account/backup` handlers in `backend/internal/httpapi/io_handlers.go`
- [ ] T062 [P] [US7] Build `02 · Import Notes`, `Map Columns`, `Import Error`, `Import Complete`, and `Export Deck` modals in `frontend/src/features/decks/ImportExportModals.tsx`
- [ ] T063 [US7] Add unit tests for CSV/TSV parsing, duplicate skipping, invalid-row diagnostics, and ZIP archive integrity in `backend/tests/unit/csvio_test.go`

**Checkpoint**: US7 complete — bulk migration and portable data backups are verified.

---

## Phase 10: User Story 8 - AI Assist & Media Discovery (Priority: P4)

**Goal**: Deliver dual-provider AI Assist (Cloudflare Workers AI default + BYOK Gemini API key) for Kanji distractors and Cloze multiple-choice distractors + review feedback, plus contextual Stock Image Search with crop and English/Japanese Audio Search with IPA, waveform player, and microphone recorder (`9 screens`: Page `04b` x9).

**Independent Test**: Generate/pin/regenerate/apply Kanji distractors on Workers AI and BYOK Gemini, generate Cloze choices and review `Cloze Multiple Choice` + `Cloze Choice Feedback`, crop & apply stock images, and preview/loop/0.75×/record audio clips.

- [ ] T064 [P] [US8] Implement `ai.Provider` interface with Cloudflare Workers AI REST adapter (`qwen2.5-7b-instruct-fast` + fallback) and BYOK Gemini adapter (decrypting `UserAccount.encryptedGeminiKey`) plus automatic 429 fallback in `backend/internal/ai/provider.go`, `backend/internal/ai/workers_ai.go`, and `backend/internal/ai/gemini.go`
- [ ] T065 [P] [US8] Implement free stock Image Search proxy + server-side crop/copy to R2 and EN/JP Audio Search proxy (Free Dictionary API / Wiktionary + free TTS fallback) in `backend/internal/discovery/images.go` and `backend/internal/discovery/audio.go`
- [ ] T066 [US8] Implement `/v1/ai/kanji-distractors`, `/v1/ai/cloze-choices`, `/v1/media/search/images*`, and `/v1/media/search/audio*` HTTP handlers in `backend/internal/httpapi/ai_media_handlers.go`
- [ ] T067 [P] [US8] Build `04b · AI Image Search`, `English Image Search` (with crop tool & `Use & find audio` chaining), and `AI Applied` / `English Media Applied` Undo toasts in `frontend/src/features/ai-assist/ImageSearchPanel.tsx`
- [ ] T068 [P] [US8] Build `04b · English Audio Search` (US/UK + Japanese, Word/Example tabs, Web Audio waveform scrubber, Loop, `0.75×` speed, Upload, and `MediaRecorder` microphone recorder) in `frontend/src/features/ai-assist/AudioSearchPanel.tsx`
- [ ] T069 [P] [US8] Build `04b · AI Distractors` (Kanji forks comparison, similarity selector, pin/regenerate, live tray) and `04b · AI Cloze Choices` (gap stepper, `WHY IT DOESN'T FIT`, excluded alternatives note, shuffle toggle) in `frontend/src/features/ai-assist/DistractorPanels.tsx`
- [ ] T070 [US8] Build `04b · Cloze Multiple Choice` (keys `1`–`4`) and `Cloze Choice Feedback` review views integrated into `ReviewRunner` in `frontend/src/features/study/cards/ClozeMultipleChoiceView.tsx`
- [ ] T071 [US8] Add unit tests for AI JSON schema validation, pinned-kanji preservation, and 429 provider fallback in `backend/tests/unit/ai_provider_test.go`

**Checkpoint**: US8 complete — full AI Assist and multimedia discovery/recording workflow operates cleanly within Always Free limits.

---

## Phase 11: User Story 9 - Progress Analytics, FSRS Presets, Settings & 30-Day Trash Recovery (Priority: P4)

**Goal**: Deliver Progress dashboard & drill-downs (Review History, 14-day Upcoming Reviews, Difficult Cards practice launch, Card Review Timeline), Study Preferences, FSRS Scheduling & New Preset (with optional immediate card rescheduling), Account Settings (avatar, AI key management, full backup, sign out other devices), Keyboard Shortcuts reference, and 30-day Trash restoration + EventBridge automated purge (`11 screens`: Page `08` x5 + Page `09` x6).

**Independent Test**: Verify KPI/chart accuracy across decks and ranges, inspect Card Timeline, practice Difficult Cards, create and apply a new FSRS preset with `Apply to existing cards now`, update BYOK Gemini key (verifying masked-only display), revoke other device sessions, and restore a trashed note with intact FSRS history.

- [ ] T072 [P] [US9] Define `FSRSPreset` model and validators in `backend/internal/domain/preset.go` enforcing `FSRSPreset.presetId`, `FSRSPreset.name`, `FSRSPreset.isDefault`, `FSRSPreset.desiredRetention`, `FSRSPreset.newCardsPerDay`, `FSRSPreset.maxReviewsPerDay`, `FSRSPreset.relearningSteps`, `FSRSPreset.maximumIntervalDays`, and `FSRSPreset.weights` per `data-model.md`
- [ ] T073 [US9] Implement Progress analytics queries (`DailyStats` range rollups, streak calculator, paginated `ReviewLog` history, `GSI2` 14-day upcoming forecast, `Rated Again Today` difficult cards, `GSI1` Card Timeline) in `backend/internal/service/progress_service.go` and `backend/internal/httpapi/progress_handlers.go`
- [ ] T074 [US9] Implement FSRS Preset CRUD + batch rescheduler (`applyToExistingNow`), Trash listing/restore (handling parent-deck restoration), and EventBridge daily maintenance Lambda (day-30 purge + R2 orphan media sweep) in `backend/internal/service/settings_service.go`, `backend/internal/httpapi/settings_handlers.go`, and `backend/cmd/maintenance/main.go`
- [ ] T075 [P] [US9] Build Page `08` views (`Progress`, `Review History`, `Upcoming Reviews` 14-day chart, `Difficult Cards` with `Practice N cards`, `Card Timeline` spacing axis) in `frontend/src/features/progress/`
- [ ] T076 [P] [US9] Build Page `09` Settings shell and views (`Study preferences`, `FSRS scheduling`, `New FSRS Preset` modal, `Account` with AI provider & BYOK Gemini key + backup + sign out other devices, `Keyboard shortcuts`, `Trash` with 30-day countdown & Restore) in `frontend/src/features/settings/`
- [ ] T077 [US9] Add unit and integration tests for streak/KPI aggregation, batch FSRS rescheduling, Trash restoration preserving FSRS state, and orphan media GC in `backend/tests/unit/progress_trash_test.go`

**Checkpoint**: All 9 User Stories and all 82 screens are implemented and independently verifiable.

---

## Phase 12: Polish, IaC Deployment & Cross-Cutting Verification

**Purpose**: Provision Always Free AWS + Cloudflare infrastructure as code, validate full OpenAPI contract and E2E flows from `quickstart.md`, and audit visual fidelity against `design/flash-go.pen`.

- [ ] T078 [P] Author Terraform IaC for DynamoDB `flash-go` (`25 RCU / 25 WCU` cap), Cognito User Pool + Google IdP + Pre-Sign-Up trigger, Go ARM64 Lambda + Function URL + CloudFront (`api.<domain>`), EventBridge daily cron, Cloudflare R2 + 24h `exports/` lifecycle + Pages + DNS, and `$1` AWS Budget alarm in `infra/terraform/`
- [ ] T079 [P] Write reproducible ARM64 Lambda build script in `infra/scripts/build-lambdas.sh`
- [ ] T080 [P] Implement OpenAPI contract test suite verifying all `/v1/*` handlers against `specs/001-flash-go-app/contracts/openapi.yaml` in `backend/tests/contract/openapi_test.go`
- [ ] T081 Implement Playwright E2E validation suite covering Scenarios A–F in `specs/001-flash-go-app/quickstart.md` in `frontend/tests/e2e/flashgo.spec.ts`
- [ ] T082 Perform visual parity review of all 82 screens against `design/flash-go.pen` and run final verification gates (`go vet ./...`, `go test -race ./...`, `pnpm tsc --noEmit`, `pnpm build`)

---

## Dependencies & Execution Order

### Phase Dependencies
- **Phase 1 (Setup)** → **Phase 2 (Foundational)** (BLOCKS all user stories).
- **MVP Core (Phases 3–5: US1, US2, US3)**: Should be built first in order US1 → US3 → US2 (or US1 + US3 + US2 in parallel once Phase 2 finishes).
- **Authoring & Specialized Cards (Phases 6–7: US4, US5)**: US5 depends on US4's `NoteEditorPage` and `cardgen` reconciler.
- **Studio, Import/Export, AI & Analytics (Phases 8–11: US6, US7, US8, US9)**: Can execute in parallel after US4 (US8 Cloze Multiple Choice integrates into US2's `ReviewRunner`; US9 Difficult Cards launches US2's `ReviewRunner` in `difficult_practice` mode).
- **Phase 12 (Polish & IaC)**: IaC (`T078`, `T079`) can start in parallel with Phase 5+; full E2E and visual audit (`T080`–`T082`) run after desired stories complete.

### Parallel Opportunities Example (MVP Sprint)
```text
After Phase 2 completes:
  Stream A (Backend Go): T015–T019 (US1) → T023–T027 (US2) → T032–T035 (US3)
  Stream B (Frontend React): T020–T021 (US1) → T028–T030 (US2) → T036–T037 (US3)
  Stream C (Infra): T078–T079 (Terraform Always Free stack + ARM64 build script)
```

### Incremental Delivery Roadmap
1. **Release 1 — MVP (Phases 1–5: US1, US2, US3)**: 27 screens — Sign in, onboard, manage decks, study daily with preloaded FSRS reviews, pause/resume, undo.
2. **Release 2 — Full Authoring & 6 Card Types (Phases 6–7: US4, US5)**: +23 screens (50 total) — Note Browser, bulk ops, Type Answer, Cloze, Image Occlusion, Kanji Builder.
3. **Release 3 — Studio & Data Portability (Phases 8–9: US6, US7)**: +12 screens (62 total) — Custom Fields, Visual & HTML/CSS Template Studio, CSV/TSV Import, Deck ZIP & Account Backup.
4. **Release 4 — AI Assist, Progress & Settings (Phases 10–12: US8, US9, Polish)**: +20 screens (**82/82 screens total**) — Workers AI + BYOK Gemini distractors, Image/Audio Search + Mic Record, full Progress Analytics, FSRS Presets, 30-day Trash + EventBridge GC.
