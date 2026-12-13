# Data Model & DynamoDB Single-Table Design: Flash Go

**Feature**: `001-flash-go-app` | **Date**: 2026-12-13 | **Database**: AWS DynamoDB (`flash-go`, `ap-southeast-1`, Provisioned `25 RCU / 25 WCU` total)

This document is the canonical source of truth for all domain entities, field constraints, state transitions, and DynamoDB Single-Table key patterns.

---

## 1. DynamoDB Table & Index Capacity Allocation (Always Free Guard)

| Resource | Partition Key | Sort Key | Provisioned Capacity | Purpose |
|---|---|---|---|---|
| **Base Table (`flash-go`)** | `PK` (S) | `SK` (S) | `10 RCU / 10 WCU` | All entity primary lookups, user-scoped hierarchies, atomic transactions |
| **`GSI1`** (`ALL` projection) | `GSI1PK` (S) | `GSI1SK` (S) | `8 RCU / 8 WCU` | Time-ordered Note Browser, Review History by date/card, 30-day Trash expiration index |
| **`GSI2`** (`ALL` projection, sparse) | `GSI2PK` (S) | `GSI2SK` (S) | `7 RCU / 7 WCU` | Active due-card queues, daily new-card queues, 14-day upcoming review forecast |
| **Total Account Allocation** | — | — | **`25 RCU / 25 WCU`** | Strictly within AWS DynamoDB Always Free (25 RCU / 25 WCU / 25 GB) |

**TTL Attribute**: `ttl` (N, Unix epoch seconds) enabled on table `flash-go`. Used as a 32-day safety net on trashed records and 24-hour auto-cleanup on temporary sessions/exports; day-30 Trash purge with R2 media cleanup runs via EventBridge Scheduler.

---

## 2. Canonical Entities & Constrained Fields

Every constrained field below defines its canonical validation rules. Implementing tasks MUST reference these definitions as `Entity.field`.

### 2.1 `UserAccount`
- **DynamoDB Key**: `PK = USER#<userId>`, `SK = PROFILE`
- **Fields**:
  - `UserAccount.userId`: string (Cognito `sub` UUID), required, immutable.
  - `UserAccount.email`: string, required, valid RFC 5322 email, max length `254`, normalized lowercase.
  - `UserAccount.displayName`: string, required after onboarding, trimmed length `1..80`.
  - `UserAccount.avatarMediaId`: string (ULID), nullable, references `MediaAsset.mediaId` of kind `image`.
  - `UserAccount.onboardingCompleted`: boolean, required, default `false`.
  - `UserAccount.dailyGoalMinutes`: integer, required, range `1..240`, default `10`.
  - `UserAccount.reminderTime`: string, required, 24-hour `HH:MM` format (`00:00`..`23:59`), default `"08:00"`.
  - `UserAccount.reminderEnabled`: boolean, required, default `true`.
  - `UserAccount.timezone`: string, required, valid IANA time zone identifier (e.g., `"Asia/Ho_Chi_Minh"`), max length `64`.
  - `UserAccount.interfaceLanguage`: enum(`"en"`), required, fixed `"en"` (English-only UI).
  - `UserAccount.autoPlayAudio`: boolean, required, default `true`.
  - `UserAccount.showKeyboardHints`: boolean, required, default `true`.
  - `UserAccount.aiProvider`: enum(`"workers_ai"`, `"gemini_byok"`), required, default `"workers_ai"`.
  - `UserAccount.encryptedGeminiKey`: string (base64 AES-256-GCM ciphertext), nullable, never serialized in API responses.
  - `UserAccount.geminiKeyHint`: string, nullable, max length `16` (e.g., `"AIza...9x2Q"`).
  - `UserAccount.lastSyncedAt`: string (RFC 3339 UTC timestamp), required.
  - `UserAccount.createdAt` / `UserAccount.updatedAt`: string (RFC 3339 UTC timestamp), required.

### 2.2 `DeviceSession`
- **DynamoDB Key**: `PK = USER#<userId>`, `SK = DEVICE#<deviceSessionId>`
- **Fields**:
  - `DeviceSession.deviceSessionId`: string (ULID), required.
  - `DeviceSession.clientType`: enum(`"web"`, `"ios"`, `"android"`), required.
  - `DeviceSession.userAgent`: string, nullable, max length `256`.
  - `DeviceSession.revoked`: boolean, required, default `false`.
  - `DeviceSession.lastSeenAt`: string (RFC 3339 UTC), required.
  - `DeviceSession.ttl`: integer (Unix epoch seconds), required (rolling 90-day expiry).

### 2.3 `FSRSPreset`
- **DynamoDB Key**: `PK = USER#<userId>`, `SK = PRESET#<presetId>`
- **Fields**:
  - `FSRSPreset.presetId`: string (ULID), required.
  - `FSRSPreset.name`: string, required, trimmed length `1..60`, unique per user (case-insensitive).
  - `FSRSPreset.isDefault`: boolean, required, default `false` (at least one preset `"Everyday"` seeded per user).
  - `FSRSPreset.desiredRetention`: number (float64), required, range `0.70..0.99`, default `0.90`.
  - `FSRSPreset.newCardsPerDay`: integer, required, range `0..500`, default `4`.
  - `FSRSPreset.maxReviewsPerDay`: integer, required, range `1..2000`, default `100`.
  - `FSRSPreset.relearningSteps`: list of strings, required, `1..5` items matching `^[1-9][0-9]*[mh]$` (e.g., `["10m"]`), max step `24h`.
  - `FSRSPreset.maximumIntervalDays`: integer, required, range `30..36500`, default `36500`.
  - `FSRSPreset.weights`: list of 19 float64 numbers (FSRS-5 default parameters), optional/defaulted from `go-fsrs`.
  - `FSRSPreset.createdAt` / `FSRSPreset.updatedAt`: string (RFC 3339 UTC), required.

### 2.4 `Deck`
- **DynamoDB Key**: `PK = USER#<userId>`, `SK = DECK#<deckId>`
- **GSI1 (when `status == "trashed"`)**: `GSI1PK = USER#<userId>#TRASH`, `GSI1SK = EXPIRES#<purgeAtISO>#DECK#<deckId>`
- **Fields**:
  - `Deck.deckId`: string (ULID), required.
  - `Deck.name`: string, required, trimmed length `1..100`.
  - `Deck.coverMediaId`: string (ULID), nullable, references `MediaAsset.mediaId` (`image`).
  - `Deck.defaultNoteTypeId`: string (ULID), required, references `NoteType.noteTypeId`.
  - `Deck.fsrsPresetId`: string (ULID), required, references `FSRSPreset.presetId`.
  - `Deck.status`: enum(`"active"`, `"archived"`, `"trashed"`), required, default `"active"`.
  - `Deck.noteCount`: integer, required, `>= 0` (maintained atomically on note create/delete/restore/move).
  - `Deck.cardCount`: integer, required, `>= 0` (maintained atomically on card sync/delete/restore/move).
  - `Deck.archivedAt`: string (RFC 3339 UTC), nullable (non-null iff `status == "archived"`).
  - `Deck.deletedAt`: string (RFC 3339 UTC), nullable (non-null iff `status == "trashed"`).
  - `Deck.purgeAt`: string (RFC 3339 UTC), nullable (`deletedAt + 30 days` when trashed).
  - `Deck.ttl`: integer (Unix epoch), nullable (`deletedAt + 32 days` when trashed).
  - `Deck.createdAt` / `Deck.updatedAt`: string (RFC 3339 UTC), required.

### 2.5 `NoteType` (with embedded `FieldDefinition` and `CardTemplate`)
- **DynamoDB Key**: `PK = USER#<userId>`, `SK = NOTETYPE#<noteTypeId>`
- **Fields**:
  - `NoteType.noteTypeId`: string (ULID), required.
  - `NoteType.name`: string, required, trimmed length `1..80`, unique per user (case-insensitive).
  - `NoteType.kind`: enum(`"basic"`, `"basic_reversed"`, `"basic_optional_reversed"`, `"type_answer"`, `"cloze"`, `"image_occlusion"`, `"kanji_builder"`, `"custom"`), required.
  - `NoteType.isBuiltIn`: boolean, required, default `false`.
  - `NoteType.fields`: ordered list of `FieldDefinition`, required, length `1..25`.
    - `FieldDefinition.fieldId`: string (ULID), required.
    - `FieldDefinition.name`: string, required, trimmed length `1..60`, unique within `NoteType.fields`, must not contain `{` or `}`.
    - `FieldDefinition.type`: enum(`"text"`, `"rich_text"`, `"image"`, `"audio"`, `"number"`, `"list"`), required.
    - `FieldDefinition.required`: boolean, required, default `false`.
    - `FieldDefinition.hideWhenEmpty`: boolean, required, default `true`.
    - `FieldDefinition.order`: integer, required, `>= 0`, contiguous.
  - `NoteType.templates`: ordered list of `CardTemplate`, required, length `1..10` (cannot delete the last remaining template).
    - `CardTemplate.templateId`: string (ULID), required.
    - `CardTemplate.name`: string, required, trimmed length `1..80` (e.g., `"Word → Meaning"`, `"Listen → Word"`).
    - `CardTemplate.frontBlocks`: list of `LayoutBlock`, required, `0..25` items.
    - `CardTemplate.backBlocks`: list of `LayoutBlock`, required, `0..25` items.
      - `LayoutBlock.fieldId`: string (ULID), required, references a `FieldDefinition.fieldId`.
      - `LayoutBlock.style`: enum(`"plain"`, `"callout"`, `"quote"`, `"badge"`), required, default `"plain"`.
      - `LayoutBlock.fontFamily`: enum(`"Poppins"`, `"Inter"`, `"Noto Sans JP"`, `"IBM Plex Mono"`), required, default `"Poppins"`.
      - `LayoutBlock.fontSizePx`: integer, required, range `12..72`, default `17`.
      - `LayoutBlock.backgroundToken`: enum(`"surface"`, `"paper"`, `"sage"`, `"lime"`, `"amber"`, `"mint"`), required, default `"paper"`.
    - `CardTemplate.frontHtml`: string, nullable, max length `16384` (Mustache template, sanitized).
    - `CardTemplate.backHtml`: string, nullable, max length `16384` (Mustache template, sanitized).
    - `CardTemplate.css`: string, nullable, max length `16384` (scoped to card container).
    - `CardTemplate.useCustomHtml`: boolean, required, default `false`.
    - `CardTemplate.typeAnswerFieldId`: string (ULID), nullable (required when `NoteType.kind == "type_answer"`).
    - `CardTemplate.optionalReverseFlagFieldId`: string (ULID), nullable (used when `NoteType.kind == "basic_optional_reversed"`).
  - `NoteType.createdAt` / `NoteType.updatedAt`: string (RFC 3339 UTC), required.

### 2.6 `Note`
- **DynamoDB Key**: `PK = USER#<userId>`, `SK = NOTE#<noteId>`
- **GSI1**:
  - Active note: `GSI1PK = USER#<userId>#NOTES`, `GSI1SK = UPDATED#<updatedAtISO>#<noteId>`
  - Trashed note: `GSI1PK = USER#<userId>#TRASH`, `GSI1SK = EXPIRES#<purgeAtISO>#NOTE#<noteId>`
- **Fields**:
  - `Note.noteId`: string (ULID), required.
  - `Note.deckId`: string (ULID), required, references `Deck.deckId`.
  - `Note.noteTypeId`: string (ULID), required, references `NoteType.noteTypeId`.
  - `Note.fields`: map of `fieldId -> FieldValue`, required; every `FieldDefinition` with `required == true` MUST have a non-empty value. Text values max length `4000` chars; `list` max `50` items.
  - `Note.tags`: list of strings, optional, max `20` tags, each trimmed length `1..40`, regex `^[a-zA-Z0-9_\-\p{L}]+$`.
  - `Note.primaryText`: string, required, max length `200` (derived from first text field for duplicate detection & Note Browser display).
  - `Note.secondaryText`: string, nullable, max length `400` (derived from second text field for Note Browser display).
  - `Note.searchText`: string, required, max length `2000` (lowercased concatenation of primaryText, secondaryText, tags, and extra text fields).
  - `Note.clozeConfig`: object, nullable (present when `NoteType.kind == "cloze"`):
    - `Note.clozeConfig.gaps`: list of `1..20` gap objects `{ gapIndex: int(1..20), answer: string(1..200), hint: string(0..200), choices: list of 0..6 { text: string(1..200), rationale: string(0..300) }, excludedAlternatives: list of string(0..10), shuffleChoices: boolean }`.
  - `Note.occlusionConfig`: object, nullable (present when `NoteType.kind == "image_occlusion"`):
    - `Note.occlusionConfig.imageMediaId`: string (ULID), required.
    - `Note.occlusionConfig.hideOtherLabels`: boolean, required, default `false`.
    - `Note.occlusionConfig.labels`: list of `1..20` callout pins `{ labelIndex: int(1..20), text: string(1..120), anchorX: float(0..1), anchorY: float(0..1), badgeX: float(0..1), badgeY: float(0..1) }`.
  - `Note.kanjiConfig`: object, nullable (present when `NoteType.kind == "kanji_builder"`):
    - `Note.kanjiConfig.targetWord`: string, required, length `1..8` Unicode runes.
    - `Note.kanjiConfig.distractors`: list of `1..11` objects `{ kanji: string(1 rune), gloss: string(0..80), similarityType: enum("shape","meaning","radical","manual"), targetIndex: int(0..7), pinned: boolean }`.
    - `Note.kanjiConfig.shuffleTiles`: boolean, required, default `true`.
    - `Note.kanjiConfig.targetGlosses`: list of `{ kanji: string(1 rune), reading: string(0..40), gloss: string(0..80) }` powering `Kanji Correction` comparison.
  - `Note.mediaIds`: list of string (ULID), optional, all `MediaAsset.mediaId` referenced by this note (for export ZIP and orphan GC).
  - `Note.status`: enum(`"active"`, `"trashed"`), required, default `"active"`.
  - `Note.deletedAt` / `Note.purgeAt` / `Note.ttl`: nullable timestamps matching `Deck` Trash semantics.
  - `Note.createdAt` / `Note.updatedAt`: string (RFC 3339 UTC), required.

### 2.7 `Card`
- **DynamoDB Key**: `PK = USER#<userId>`, `SK = CARD#<cardId>`
- **GSI1**: `GSI1PK = USER#<userId>#NOTE#<noteId>`, `GSI1SK = CARD#<cardKey>` (fast lookup of all cards belonging to a Note)
- **GSI2 (Sparse — populated ONLY when `status == "active"`, `suspended == false`, and parent Deck `status == "active"`)**:
  - If `fsrs.state == "new"`: `GSI2PK = USER#<userId>#QUEUE`, `GSI2SK = NEW#<deckId>#<createdAtISO>#<cardId>`
  - If `fsrs.state` in `("learning", "review", "relearning")`: `GSI2PK = USER#<userId>#QUEUE`, `GSI2SK = DUE#<dueISO>#<deckId>#<cardId>`
- **Fields**:
  - `Card.cardId`: string (ULID), required.
  - `Card.noteId`: string (ULID), required, references `Note.noteId`.
  - `Card.deckId`: string (ULID), required, references `Deck.deckId`.
  - `Card.noteTypeId`: string (ULID), required, references `NoteType.noteTypeId`.
  - `Card.templateId`: string (ULID), required, references `CardTemplate.templateId`.
  - `Card.cardKey`: string, required, max length `64` (deterministic key within note: `tpl:<templateId>`, `cloze:<gapIndex>`, or `io:<labelIndex>` so editing a note updates cards in place without losing FSRS history).
  - `Card.ordinal`: integer, required, `>= 1` (e.g., Card 1 of 2).
  - `Card.suspended`: boolean, required, default `false`.
  - `Card.bookmarked`: boolean, required, default `false`.
  - `Card.status`: enum(`"active"`, `"archived"`, `"trashed"`), required, default `"active"`.
  - `Card.fsrs`: embedded FSRS-5 state object, required:
    - `Card.fsrs.state`: enum(`"new"`, `"learning"`, `"review"`, `"relearning"`), required, default `"new"`.
    - `Card.fsrs.due`: string (RFC 3339 UTC), required.
    - `Card.fsrs.stability`: number (float64), required, `>= 0`.
    - `Card.fsrs.difficulty`: number (float64), required, `0..10`.
    - `Card.fsrs.elapsedDays`: integer, required, `>= 0`.
    - `Card.fsrs.scheduledDays`: integer, required, `>= 0`.
    - `Card.fsrs.reps`: integer, required, `>= 0`.
    - `Card.fsrs.lapses`: integer, required, `>= 0`.
    - `Card.fsrs.step`: integer, required, `>= 0` (active relearning step index).
    - `Card.fsrs.lastReview`: string (RFC 3339 UTC), nullable.
  - `Card.createdAt` / `Card.updatedAt`: string (RFC 3339 UTC), required.

### 2.8 `StudySession`
- **DynamoDB Key**: `PK = USER#<userId>`, `SK = SESSION#<sessionId>`
- **GSI1**: `GSI1PK = USER#<userId>#SESSIONS`, `GSI1SK = ACTIVE#<updatedAtISO>#<sessionId>` (only while `status in ("active", "paused")`)
- **Fields**:
  - `StudySession.sessionId`: string (ULID), required.
  - `StudySession.mode`: enum(`"deck_review"`, `"difficult_practice"`), required.
  - `StudySession.deckId`: string (ULID), nullable (required when `mode == "deck_review"`).
  - `StudySession.status`: enum(`"active"`, `"paused"`, `"completed"`, `"abandoned"`), required, default `"active"`.
  - `StudySession.options`: object, required:
    - `StudySession.options.reviewLimit`: integer, required, range `0..2000`.
    - `StudySession.options.newLimit`: integer, required, range `0..500`.
    - `StudySession.options.order`: enum(`"reviews_first"`, `"new_first"`, `"mixed"`), required, default `"reviews_first"`.
    - `StudySession.options.autoPlayAudio`: boolean, required.
  - `StudySession.cardIds`: ordered list of string (`Card.cardId`), required, `1..500`.
  - `StudySession.currentIndex`: integer, required, `0..len(cardIds)`.
  - `StudySession.reviewedCount`: integer, required, `>= 0`.
  - `StudySession.studyTimeMs`: integer, required, `>= 0`.
  - `StudySession.ratingCounts`: object `{ again: int>=0, hard: int>=0, good: int>=0, easy: int>=0 }`, required.
  - `StudySession.againCardIds`: list of string (`Card.cardId`), required (deduplicated set of cards rated `Again` in this session).
  - `StudySession.lastReviewEventId`: string (UUID), nullable (for `Ctrl+Z` single-step undo).
  - `StudySession.startedAt` / `StudySession.updatedAt` / `StudySession.completedAt`: RFC 3339 UTC timestamps.
  - `StudySession.ttl`: integer (Unix epoch), nullable (set to `completedAt + 30 days` on completion).

### 2.9 `ReviewLog`
- **DynamoDB Key**: `PK = USER#<userId>`, `SK = REVIEW#<reviewedAtISO>#<reviewEventId>`
- **Idempotency Guard Key**: `PK = USER#<userId>`, `SK = REVEVENT#<reviewEventId>` (written atomically in same `TransactWriteItems` with `attribute_not_exists(SK)`)
- **GSI1**: `GSI1PK = USER#<userId>#CARD#<cardId>`, `GSI1SK = REVIEW#<reviewedAtISO>#<reviewEventId>` (powers `Card Timeline` directly in 1 query!)
- **Fields**:
  - `ReviewLog.reviewEventId`: string (UUID v4/v7), required, idempotency key.
  - `ReviewLog.sessionId`: string (ULID), required.
  - `ReviewLog.cardId`: string (ULID), required.
  - `ReviewLog.noteId`: string (ULID), required.
  - `ReviewLog.deckId`: string (ULID), required.
  - `ReviewLog.rating`: enum(`"again"`, `"hard"`, `"good"`, `"easy"`), required.
  - `ReviewLog.durationMs`: integer, required, range `0..600000` (capped at 10 min per card to avoid idle skew).
  - `ReviewLog.cardLabel`: string, required, max length `120` (snapshot of primary word for fast Review History display).
  - `ReviewLog.prevFsrs`: embedded `Card.fsrs` snapshot before rating (enables exact `Ctrl+Z` undo).
  - `ReviewLog.nextFsrs`: embedded `Card.fsrs` snapshot after rating.
  - `ReviewLog.intervalDays`: number (float64), required, `>= 0`.
  - `ReviewLog.intervalLabel`: string, required, max length `32` (e.g., `"10 min"`, `"5 days"`).
  - `ReviewLog.undone`: boolean, required, default `false`.
  - `ReviewLog.reviewedAt`: string (RFC 3339 UTC), required.
  - `ReviewLog.localDate`: string (`YYYY-MM-DD` in user's configured time zone), required.

### 2.10 `DailyStats`
- **DynamoDB Key**: `PK = USER#<userId>`, `SK = DAILY#<localDate>#<deckId>` (plus `DECK = ALL` rollup item `DAILY#<localDate>#ALL` updated in the same transaction!)
- **Fields**:
  - `DailyStats.localDate`: string (`YYYY-MM-DD`), required.
  - `DailyStats.deckId`: string (ULID or `"ALL"`), required.
  - `DailyStats.reviews`: integer, required, `>= 0`.
  - `DailyStats.recalled`: integer, required, `>= 0` (`hard + good + easy`).
  - `DailyStats.againCount`: integer, required, `>= 0`.
  - `DailyStats.studyTimeMs`: integer, required, `>= 0`.
  - `DailyStats.updatedAt`: string (RFC 3339 UTC), required.

### 2.11 `MediaAsset`
- **DynamoDB Key**: `PK = USER#<userId>`, `SK = MEDIA#<mediaId>`
- **Fields**:
  - `MediaAsset.mediaId`: string (ULID), required.
  - `MediaAsset.kind`: enum(`"image"`, `"audio"`), required.
  - `MediaAsset.mimeType`: enum(`"image/jpeg"`, `"image/png"`, `"image/webp"`, `"image/gif"`, `"audio/mpeg"`, `"audio/wav"`, `"audio/ogg"`, `"audio/webm"`, `"audio/mp4"`), required.
  - `MediaAsset.sizeBytes`: integer, required, range `1..5242880` (5 MB max).
  - `MediaAsset.filename`: string, required, max length `160`.
  - `MediaAsset.r2Key`: string, required, format `u/<userHash>/<mediaId>.<ext>`.
  - `MediaAsset.publicUrl`: string, required (`https://media.<domain>/u/<userHash>/<mediaId>.<ext>`).
  - `MediaAsset.source`: enum(`"upload"`, `"stock_search"`, `"dictionary"`, `"tts"`, `"mic_record"`, `"starter_seed"`), required.
  - `MediaAsset.audioMeta`: object, nullable (`ipa: string(0..64)`, `accent: enum("us","uk","jp","other")`, `durationMs: int(0..120000)`, `waveformPeaks: list of 0..64 float(0..1)`).
  - `MediaAsset.cropMeta`: object, nullable (`x: float(0..1)`, `y: float(0..1)`, `width: float(0..1)`, `height: float(0..1)`).
  - `MediaAsset.refCount`: integer, required, `>= 0` (objects with `refCount == 0` older than 7 days are swept by EventBridge GC).
  - `MediaAsset.createdAt`: string (RFC 3339 UTC), required.

---

## 3. Core State Transitions

1. **Deck Lifecycle**:
   - `active` → `archived` (sets `archivedAt`, removes deck's cards from `GSI2` queue).
   - `archived` → `active` (clears `archivedAt`, restores non-suspended cards to `GSI2` queue).
   - `active | archived` → `trashed` (sets `deletedAt`, `purgeAt = +30d`, `ttl = +32d`, removes cards from `GSI2`, moves deck to `GSI1` Trash index).
   - `trashed` → `active` (Restore within 30 days: clears `deletedAt`/`purgeAt`/`ttl`, restores all notes/cards and re-inserts active cards into `GSI2` with **unchanged FSRS fields**).
   - `trashed` → *purged* (EventBridge daily sweep at `now >= purgeAt`: hard-deletes deck, notes, cards, decrements `MediaAsset.refCount`, deletes R2 objects where `refCount == 0`).
2. **Card FSRS State Machine (`go-fsrs`)**:
   - `new` → `learning` (on `Again`/`Hard`/`Good` with short step) or `review` (on `Easy`).
   - `learning` → `review` (graduated) or stays `learning` (on `Again`).
   - `review` → `review` (on `Hard`/`Good`/`Easy`) or `relearning` (on `Again`, increments `lapses`).
   - `relearning` → `review` (graduated from relearning steps) or stays `relearning` (on `Again`).
3. **StudySession Lifecycle**:
   - `active` ↔ `paused` (on `Esc`/Pause and Resume from Study dashboard).
   - `active` → `completed` (when final card is rated; transitions Study dashboard to Session Complete / Caught Up).
   - `paused` → `abandoned` (if learner explicitly starts a fresh session overriding an old paused session on the same deck).

---

## 4. Primary Access Pattern Matrix

| Access Pattern | Index | Key Condition | Est. RCUs (Personal Scale) |
|---|---|---|---|
| Fetch user profile, presets, decks, note types | Base Table | `PK = USER#<uid>`, `SK BEGINS_WITH ...` | 1–3 RCU |
| Today's due cards across all decks | `GSI2` | `GSI2PK = USER#<uid>#QUEUE`, `GSI2SK BETWEEN 'DUE#' AND 'DUE#<endOfToday>'` | 2–5 RCU |
| Deck's new cards (up to daily limit) | `GSI2` | `GSI2PK = USER#<uid>#QUEUE`, `GSI2SK BEGINS_WITH 'NEW#<deckId>#'`, `Limit = N` | 1–2 RCU |
| 14-day Upcoming Reviews forecast | `GSI2` | `GSI2PK = USER#<uid>#QUEUE`, `GSI2SK BETWEEN 'DUE#<tomorrow>' AND 'DUE#<+14d>'` | 2–5 RCU |
| Note Browser (sorted by last edited) | `GSI1` | `GSI1PK = USER#<uid>#NOTES`, `ScanIndexForward = false` | 3–10 RCU |
| All Cards of a Note | `GSI1` | `GSI1PK = USER#<uid>#NOTE#<noteId>` | 1 RCU |
| Review History (by date range) | Base Table | `PK = USER#<uid>`, `SK BETWEEN 'REVIEW#<start>' AND 'REVIEW#<end>'` | 1–3 RCU |
| Card Review Timeline | `GSI1` | `GSI1PK = USER#<uid>#CARD#<cardId>` | 1 RCU |
| Progress KPIs & Daily Chart (7/30/90d) | Base Table | `PK = USER#<uid>`, `SK BETWEEN 'DAILY#<from>' AND 'DAILY#<to>~'` | 1–3 RCU |
| Trash list (30-day recovery) | `GSI1` | `GSI1PK = USER#<uid>#TRASH` | 1 RCU |
