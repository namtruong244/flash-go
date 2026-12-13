# Feature Specification: Flash Go Personal Vocabulary Flashcard Application

**Feature Branch**: `001-flash-go-app`

**Created**: 2026-12-13

**Status**: Draft

**Input**: Complete 82-screen personal vocabulary flashcard web application ("Flash Go — Field Notes") supporting FSRS spaced repetition, Anki-style Note-to-Cards modeling, six interactive card types (including Kanji Builder and Image Occlusion), visual & template layout studio, CSV/TSV import/export, AI-assisted distractor/media discovery, progress analytics, settings, and 30-day Trash recovery, designed for desktop web study and future companion mobile apps.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Account Onboarding & First Deck Setup (Priority: P1)

A learner visits Flash Go for the first time, signs in with Google (primary flow) or an optional six-digit email verification code, sets up their display name, daily study goal, and daily reminder time with time zone, and initializes their library by choosing a starter deck (`English in Motion` or `Everyday Japanese`), creating an empty deck, or importing notes from a file.

**Why this priority**: Authentication, optional personal email allowlisting, and initial account setup establish tenant isolation and produce the learner's first studyable deck so all downstream flows work immediately.

**Independent Test**: Can be fully tested by signing in as a new allowlisted learner, completing the 2-step study plan and first deck setup, verifying starter cards appear on the Study dashboard, and testing email code verification/expiry error handling and sign-out from the Profile Menu.

**Screens Covered (6)**: `00 · Welcome`, `00 · Email Code`, `00 · Expired Code`, `00 · First Study Plan`, `00 · First Deck`, `09 · Profile Menu`.

**Acceptance Scenarios**:

1. **Given** an unauthenticated learner on the Welcome screen, **When** they choose "Continue with Google" with an authorized email, **Then** they are authenticated and routed to Setup Step 1 ("Make a study plan") if new, or directly to Study Today if already onboarded.
2. **Given** an unauthenticated learner requesting a sign-in code (when email code login is enabled), **When** they enter the valid six-digit code within 10 minutes, **Then** they are verified and signed in; if the code is expired, the Expired Code state displays `"This code expired. Request a new code to continue."` with actions to send a new code or use another email.
3. **Given** a new learner on Setup Step 1, **When** they enter their display name, daily study goal (e.g., 10 minutes), and reminder time + time zone, **Then** their profile preferences are saved and they advance to Setup Step 2 ("Your first deck").
4. **Given** a new learner on Setup Step 2, **When** they select a starter deck (`English in Motion` or `Everyday Japanese`), create an empty deck, or initiate file import, **Then** the corresponding deck is provisioned and the learner lands on Study Today or the new deck workspace.
5. **Given** an unauthorized email attempting to register when personal allowlist mode is active, **When** sign-in is submitted, **Then** access is denied with a clear invitation-only message and no account data is created.

---

### User Story 2 - Daily Study Dashboard & Core Flashcard Review (Priority: P1)

A learner opens the Study dashboard, sees today's due reviews and new cards with estimated duration, optionally customizes session options (review count, new card count, card order, automatic audio playback), studies flashcards with preloaded cards and media for instant card-to-card transitions, rates recall on a 4-grade FSRS scale (`Again`, `Hard`, `Good`, `Easy`) using clicks or keyboard shortcuts, pauses/resumes mid-session without losing progress, and completes the session to view summary results or the Caught Up dashboard.

**Why this priority**: Daily spaced-repetition review is the core daily habit loop of a flashcard application; without fast, reliable FSRS review and session persistence, no other capability delivers study value.

**Independent Test**: Can be fully tested by starting a review session on a deck with due and new cards (Basic, Basic & Reversed, Optional Reversed, Photo Recall), verifying all session cards and media preload up front, flipping cards via button or `Space`, rating with `1`–`4`, undoing with `Ctrl+Z`, bookmarking with `B`, pausing with `Esc`, resuming from the saved card index, and completing the session to verify updated FSRS due dates.

**Screens Covered (14)**: `01 · Today`, `01 · Session Options`, `01 · Session Paused`, `01 · Session Complete`, `01 · Caught Up`, `01 · Resume Study`, `06 · Flash Go — Field Notes`, `06 · Basic`, `06 · Basic (and reversed card)`, `06 · Basic (optional reversed card)`, `06 · Photo Recall`, `06 · Basic Question`, `06 · Reverse Question`, `06 · Forward Question`.

**Design Note**: On all Review answer screens, the horizontal drag slider (`Slide left to hide the answer`) shown in the static mockup is intentionally omitted. Card imagery serves strictly as a visual question prompt or contextual hint alongside the text pane, and learners toggle between question and answer via `Show answer`, `Back to question`, or `Space`.

**Acceptance Scenarios**:

1. **Given** a learner with due cards on Study Today, **When** they click "Start review", **Then** the entire ordered session queue (cards, note fields, templates, precomputed next-interval previews for Again/Hard/Good/Easy, and media references) is loaded before the first card appears so subsequent card flips and transitions happen instantaneously without network blocking.
2. **Given** a learner opening Session Options, **When** they adjust review count, new card count, queue order (`Reviews first, then new cards`, `New cards first`, or `Mixed`), and auto-play audio, and click "Start N cards", **Then** the session queue strictly reflects those overrides for that session.
3. **Given** a learner viewing a Question card (Basic, Reverse, Optional Reversed, or Photo Recall), **When** they press `Space` or click "Show answer", **Then** the Answer side is shown with pronunciation audio control, phonetic text, meaning, example sentence, bookmark toggle, "Back to question" button, and four FSRS rating buttons displaying live calculated next-review intervals (`Again`, `Hard`, `Good`, `Easy`) with relative interval dot indicators.
4. **Given** a learner on card 8 of 20 who clicks "Pause" or presses `Esc`, **When** they choose "Finish later", **Then** all 8 completed ratings remain saved and the Study dashboard transitions to the Resume Study state (`8 of 20 reviewed`) allowing seamless resumption from card 9.
5. **Given** a learner rating a card and pressing `Ctrl+Z`, **When** undo is triggered within the active session, **Then** the previous card returns to screen and its rating and FSRS state are reverted to before that rating.
6. **Given** a learner finishing the final card in the session, **When** the last rating is submitted, **Then** the Session Complete summary displays total cards reviewed, total study time, recall ratio, breakdown counts for Again/Hard/Good/Easy, and a direct link to revisit cards rated Again; returning to Study when zero cards remain due shows the Caught Up screen with tomorrow's upcoming preview and current streak.

---

### User Story 3 - Deck Library, Details & Lifecycle Management (Priority: P1)

A learner views all active decks in the Deck Library, inspects an individual deck's queue, recently edited notes, and 7-day upcoming review forecast, creates new decks with a default note type and scheduling preset, edits deck options or metadata, archives/restores inactive decks, and soft-deletes unwanted decks to Trash (retained for 30 days).

**Why this priority**: Decks are the top-level organizational unit for grouping vocabulary by language or topic, assigning FSRS presets, and launching study sessions.

**Independent Test**: Can be fully tested by creating a new deck (observing the Empty Deck state), adding notes, inspecting Deck Details and its 7-day forecast bar chart, renaming and changing its scheduling preset/default note type, archiving and restoring it from Archived Decks, and moving a deck to Trash.

**Screens Covered (7)**: `02 · Deck Library`, `02 · Deck Details`, `02 · Empty Deck`, `02 · Create Deck`, `02 · Manage Deck`, `02 · Archived Decks`, `02 · Deck Options`.

**Acceptance Scenarios**:

1. **Given** a learner on Deck Library, **When** they click "Create deck", enter a deck name, choose a default note type and scheduling preset, and confirm, **Then** the deck is created and opening it displays the Empty Deck onboarding state with "Create note" and "Import notes" actions.
2. **Given** a deck containing notes, **When** the learner opens Deck Details, **Then** the screen displays note and card counts, today's queue summary (due, new, estimated minutes), the 3 most recently edited notes, and a 7-day upcoming review bar chart.
3. **Given** a learner opening Manage Deck, **When** they rename the deck or choose "Archive deck", **Then** renaming updates everywhere immediately, and archiving excludes the deck's cards from daily study queues while preserving full history and listing the deck in Archived Decks with a one-click "Restore deck" button.
4. **Given** a learner opening Deck Options, **When** they change the assigned FSRS scheduling preset or default note type and click "Done", **Then** future study sessions and new notes in that deck use the updated settings.
5. **Given** a learner choosing "Move to trash" in Manage Deck, **When** confirmed, **Then** the deck and its notes/cards are removed from active queues and retained in Trash for 30 days before permanent deletion.

---

### User Story 4 - Note Browser, Bulk Management & Core Note Creation (Priority: P2)

A learner browses, searches, filters (by note type and tags), and sorts notes within a deck or across all decks, selects a note type to create or edit a note with rich fields (including image and audio attachments) alongside a live Front/Back card layout view, creates new custom note types based on existing or blank templates, and performs bulk actions (move deck, add tags, suspend from reviews, or soft-delete multiple notes).

**Why this priority**: Vocabulary learning requires fast authoring, lookup, tagging, and cleanup of notes; establishing the Anki-style 1-Note-to-N-Cards authoring workflow unlocks every specialized card type.

**Independent Test**: Can be fully tested by choosing a note type, creating a `Bird vocabulary` note that generates 2 cards (`Word -> Meaning` and `Meaning -> Word`), verifying the "Note saved" confirmation toast, searching and inspecting the side preview in Note Browser, bulk-editing 3 notes (tags + suspend), and soft-deleting notes with Trash confirmation.

**Screens Covered (10)**: `03 · Note Browser`, `03 · Choose Note Type`, `03 · Note Types`, `03 · Create Note Type`, `03 · New Note`, `03 · Note Saved`, `03 · Edit Multiple Notes`, `03 · Delete Notes`, `03 · Search Notes`, `04 · Custom Note Editor`.

**Acceptance Scenarios**:

1. **Given** a learner on Note Browser, **When** they enter a search query (matching words, meanings, or tags) or filter by note type/tags/sort order, **Then** matching notes are listed with pagination and selecting a note reveals a quick preview panel with note type, linked card count, excerpt, and an "Edit note" action.
2. **Given** a learner clicking "Add note", **When** they select a note type on Choose Note Type, fill required fields (marked with `*`) and optional fields (Example, Image, Audio, Memory cue), and click "Save note", **Then** the note and all linked cards defined by that note type's templates are created/updated and a confirmation toast (`"Note saved. N cards updated."`) appears with a "View cards" action.
3. **Given** a learner viewing Note Types, **When** they click "Create note type", supply a name, pick a base template ("Start from"), optionally enable "Create a reverse card", and click "Create and edit", **Then** the new note type is created with copied fields/templates and opens for editing.
4. **Given** a learner selecting 3 notes in Note Browser, **When** they open "Edit Multiple Notes", **Then** they can move all selected notes to another deck, append tags, toggle "Suspend from reviews" (excluding linked cards from study queues), or initiate bulk deletion.
5. **Given** a learner initiating "Delete notes", **When** they confirm "Move to trash" in the dialog showing exact note and linked card counts, **Then** all linked cards leave the review queue and remain recoverable in Trash for 30 days with scheduling history intact.

---

### User Story 5 - Interactive Study Modes & Specialized Note Editors (Priority: P2)

A learner authors and reviews four specialized interactive flashcard formats beyond standard Basic cards: **Type Answer** (listen and type spelling with character-by-character diff feedback), **Cloze** (multi-gap passage completion with per-gap hints and optional multiple-choice mode), **Image Occlusion** (numbered callout pins positioned on an image where each label creates a card), and **Kanji Builder** (assembling Japanese words in exact character order from a shuffled 8-kanji tray with per-character mistake feedback).

**Why this priority**: These four active-recall formats differentiate Flash Go from basic flashcard tools and directly support both English listening/spelling/context study and Japanese Kanji mastery.

**Independent Test**: Can be fully tested by authoring one note of each specialized type (`Type Answer`, `Cloze`, `Image Occlusion`, `Kanji Builder`), verifying generated cards match gaps/labels, and reviewing each card end-to-end including spelling diff highlighting, cloze hint reveal, image pin reveal, and Kanji tile placement/undo/reset/correction explanation.

**Screens Covered (13)**: `04 · Custom Type Answer Editor`, `04 · Custom Cloze Editor`, `04 · Custom Image Occlusion Editor`, `04 · Custom Kanji Builder Editor`, `06 · Basic (type in the answer)`, `06 · Listen and Type`, `06 · Cloze`, `06 · Cloze Question`, `06 · Image Occlusion`, `06 · Masked Image`, `07 · Kanji Builder`, `07 · Kanji Answer`, `07 · Kanji Correction`.

**Acceptance Scenarios**:

1. **Given** a `Type Answer` note, **When** the learner edits it, **Then** they choose which field to check against the typed response and can test-type directly in the editor preview; during review (`Listen and Type`), pressing `Enter` or clicking "Check answer" highlights missing, wrong, or extra characters side-by-side (`YOU TYPED` vs `CORRECT SPELLING`) alongside any spelling hint before FSRS rating.
2. **Given** a `Cloze` note, **When** the learner selects words in the passage and clicks "Add gap" (creating numbered gaps `1`, `2`, ...) with optional per-gap hints, **Then** one card is generated per gap; during review (`Cloze Question` → `Cloze`), the active gap is masked with an optional "Show hint" toggle and revealed inline on answer.
3. **Given** an `Image Occlusion` note, **When** the learner uploads/selects an image and positions numbered callout pins (`01`, `02`, `03`, each with anchor coordinates on the image and a label), optionally toggling "Hide other labels", **Then** each label generates its own card; during review (`Masked Image` → `Image Occlusion`), the target pin is highlighted as `?` and reveals the label word, audio, definition, and example on answer.
4. **Given** a `Kanji Builder` note with a target word (e.g., `自転車`), reading (`じてんしゃ`), meaning (`Bicycle`), and distractor kanji, **When** reviewed (`Kanji Builder`), **Then** the card presents empty ordered kanji slots and an 8-tile numbered tray (`1`–`8`, optionally shuffled each review) supporting mouse click or keys `1`–`8`, click-to-remove on placed tiles, `Undo`, `Reset`, and `Check answer`.
5. **Given** a learner submitting an assembled Kanji word, **When** all positions match the target word, **Then** `Kanji Answer` displays the completed word and example sentence + translation with FSRS rating controls; **When** one or more positions differ, **Then** `Kanji Correction` highlights the mismatched slot(s) and explains the chosen kanji versus the correct kanji (including gloss comparison when available) before FSRS rating.

---

### User Story 6 - Custom Field Management & Card Template Studio (Priority: P3)

A power learner customizes the schema and appearance of any Note Type by adding new fields (choosing field type, initial value for the current note, Front/Back placement, and required flag), reordering or deleting fields across all notes of that type, adding extra card templates from the same note (e.g., `Listen -> Word`), styling individual field blocks (Callout/Plain style, font, size, background swatch), editing raw HTML/CSS Mustache templates (`{{Field}}`, `{{#Field}}...{{/Field}}`) with live validation and side-by-side preview, and previewing the rendered interactive card.

**Why this priority**: Full Anki-style extensibility lets the learner tailor card structure for any vocabulary domain (verbs, idioms, Japanese grammar, JLPT Kanji) without developer intervention.

**Independent Test**: Can be fully tested by adding a `Memory cue` field to `Bird vocabulary`, dragging it on the layout, applying a Callout block style, adding a 3rd card template (`Listen -> Word`), editing HTML/CSS template code and verifying live preview + missing-field diagnostics, previewing both card sides, and deleting a custom field after confirming data-loss impact.

**Screens Covered (7)**: `05 · Add Field`, `05 · Manage Fields`, `05 · Remove Field`, `05 · Template Code`, `05 · Card Preview`, `05 · Add Template`, `05 · Block Style`.

**Acceptance Scenarios**:

1. **Given** a learner clicking "Add field" inside a Note Editor or Manage Fields, **When** they specify Field Name, Field Type (`Text`, `Rich text`, `Image`, `Audio`, `Number`, `List`), optional value for the current note, target card side (`Front`/`Back`), and `Required` toggle, **Then** the field is added to the Note Type schema for all notes of that type and placed on the selected card side.
2. **Given** a learner in Manage Fields, **When** they drag fields to reorder them, edit field settings (`Name`, `Type`, `Required`, `Hide when empty`), and click "Save changes", **Then** the editor field order and settings update without breaking existing card layouts, and usage counts ("Used on" and "Notes with data") remain accurate.
3. **Given** a learner clicking "Delete field" on a field with saved note values, **When** the confirmation dialog warns how many notes and saved values will be permanently lost and which template blocks will be removed, **Then** confirming removes the field from the schema, templates, and stored notes.
4. **Given** a learner clicking "Add card" in Card layout, **When** they name a new template (e.g., `Listen -> Word`) and select Front and Back fields, **Then** a new template is added to the Note Type and corresponding cards are generated for existing notes of that type.
5. **Given** a learner opening "Field appearance" (`Block Style`) on a layout block, **When** they configure Style (`Plain`, `Callout`, `Quote`, `Badge`), Font, Font Size, and Background swatch and click "Apply style", **Then** the card layout preview and review rendering reflect the styling.
6. **Given** a learner opening `HTML / CSS` (`Template Code`), **When** they edit Front, Back, or CSS tabs or use "Insert field", **Then** the editor validates all `{{Field}}` placeholders against the Note Type schema (displaying `"All fields found"` or flagging unknown field names), safely sanitizes HTML/CSS to prevent script execution, and updates the live preview (with "Preview both sides" toggle).

---

### User Story 7 - CSV/TSV Import, Deck Export & Full Account Backup (Priority: P3)

A learner imports vocabulary in bulk from CSV or TSV files with explicit column-to-field mapping, automatic duplicate detection, and row-level missing-field error handling (choose new file or skip invalid rows); exports any deck as UTF-8 CSV or as a ZIP archive bundling CSV plus referenced images and audio; and downloads a complete account backup containing all decks, notes, media, and FSRS study history.

**Why this priority**: Personal vocabulary learners routinely migrate decks from Anki/spreadsheets and rely on portable backups so years of spaced-repetition history are never locked in.

**Independent Test**: Can be fully tested by importing a valid CSV with 1 duplicate row (verifying skip count and new card count), importing a CSV with 2 rows missing required fields (verifying row-level error list and "Skip N rows" recovery), exporting a deck with media as a ZIP archive and verifying CSV + media files inside, and triggering a full account backup download from Account Settings.

**Screens Covered (5 + Account Backup action)**: `02 · Import Notes`, `02 · Map Columns`, `02 · Import Complete`, `02 · Import Error`, `02 · Export Deck` *(plus backup action on `09 · Account`)*.

**Acceptance Scenarios**:

1. **Given** a learner uploading a `.csv` or `.tsv` file in Import Notes, **When** they select a destination deck and target note type and proceed to Map Columns, **Then** the system auto-suggests column-to-field mappings with sample row previews and displays the count of new notes and duplicate entries to be skipped.
2. **Given** an uploaded CSV/TSV file where one or more rows are missing a required field for the chosen note type, **When** validated, **Then** the Import Error dialog lists every failing row number, the missing field name, and row content snippet, offering "Choose new file" or "Skip N rows" to proceed with valid rows.
3. **Given** a completed import, **When** notes are committed, **Then** the Import Complete dialog reports exact added note/card counts, lists skipped duplicate keys, and provides an "Open deck" action.
4. **Given** a learner opening Export Deck, **When** they choose UTF-8 CSV or enable "Include media in a ZIP file" and click "Download", **Then** a valid UTF-8 CSV or ZIP containing the CSV and all referenced image/audio assets for that deck is generated and downloaded.
5. **Given** a learner in Account Settings clicking "Download a backup", **When** the backup archive is generated, **Then** it includes all active and archived decks, note types, notes, cards, review logs, FSRS presets, and referenced media assets in a documented portable archive format.

---

### User Story 8 - AI Assist & Media Discovery (Priority: P4)

While editing a note, a learner uses integrated assistants to speed up rich card creation: searching context-matched stock photos (with crop adjustment and manual upload), searching or generating US/UK English and Japanese audio pronunciations (with IPA transcription, word vs. example sentence toggle, waveform playback with loop and 0.75× speed, file upload, and in-browser microphone recording), generating AI-powered Kanji distractors categorized by Shape/Meaning/Radical with pinning and regeneration, and generating AI-powered Cloze multiple-choice distractors with grammatical explanations ("Why it doesn't fit") and valid-synonym exclusions — which then power the interactive Cloze Multiple Choice review mode.

**Why this priority**: AI-assisted distractor crafting and media lookup dramatically cut note-authoring friction from minutes per card to seconds while remaining cleanly decoupled from core study functionality.

**Independent Test**: Can be fully tested using either the default built-in AI assistant or a personal Gemini API key configured in Settings: generating and pinning Kanji distractors, applying them with Undo support; generating Cloze choices with explanations and reviewing the resulting `Cloze Multiple Choice` + `Cloze Choice Feedback` screens; searching/cropping an image; and searching/previewing/recording audio.

**Screens Covered (9)**: `04b · AI Image Search`, `04b · AI Distractors`, `04b · AI Applied`, `04b · AI Cloze Choices`, `04b · Cloze Multiple Choice`, `04b · Cloze Choice Feedback`, `04b · English Image Search`, `04b · English Audio Search`, `04b · English Media Applied`.

**Acceptance Scenarios**:

1. **Given** a learner editing a Kanji Builder note who clicks "AI suggest", **When** they select similarity mode (e.g., `Mixed similarity`, `Shape`, `Meaning`, `Radical`) and distractor count (1–8), **Then** the assistant returns candidate kanji grouped under each target kanji with glosses and similarity tags; pinned candidates persist across "Regenerate", the tray preview updates live (`N correct + M distractors`), and clicking "Apply N choices" populates the note with an Undo toast.
2. **Given** a learner editing a Cloze note who clicks "AI choices", **When** distractors are generated for a gap, **Then** each suggestion displays a rationale under `WHY IT DOESN'T FIT`, valid alternative answers (e.g., `"dove"` for past tense of `"dive"`) are explicitly called out as excluded, the learner can step through gaps ("Next gap"), toggle "Shuffle choices", and apply them.
3. **Given** a Cloze card configured with multiple-choice distractors, **When** reviewed, **Then** `Cloze Multiple Choice` presents 4 numbered choices (`1`–`4`); selecting an answer immediately transitions to `Cloze Choice Feedback` displaying the completed passage, whether the choice matched, the specific explanation for any wrong choice (e.g., `"Dives is present tense. Use dived here."`), and FSRS rating buttons.
4. **Given** a learner clicking "Find images" on an English or Japanese note, **When** a contextual query is prefilled from the note's word, meaning, and example, **Then** the learner can search stock photos, load more photos, adjust card crop framing, upload a local image instead, and apply via "Use photo" or chain straight to "Use & find audio".
5. **Given** a learner clicking "Find audio", **When** searching a word or example sentence in English or Japanese, **Then** available recordings (e.g., US English `/pɝːtʃ/`, UK English `/pɜːtʃ/`, Japanese reading/sentence) appear with duration and interactive waveform preview supporting play/pause, loop, and `0.75×` playback speed, plus "Upload" and "Record" (microphone capture) fallbacks, applying with an Undo toast.

---

### User Story 9 - Progress Analytics, FSRS Presets, Settings & 30-Day Trash Recovery (Priority: P4)

A learner tracks study momentum and retention on the Progress dashboard (filtering by deck and time range), drills into paginated Review History, 14-day Upcoming Reviews forecast, Difficult Cards (with a one-click "Practice N cards" mini-session for cards rated Again), and individual Card Review Timelines; configures Study Preferences, custom FSRS Scheduling Presets per deck (including optional immediate rescheduling of existing cards), Account settings (display name, avatar, sync status, AI provider key, sign out other devices), Keyboard Shortcuts reference, and 30-day Trash restoration.

**Why this priority**: Analytics, tunable FSRS retention targets, and 30-day recovery close the long-term retention loop and protect personal vocabulary archives over months and years of study.

**Independent Test**: Can be fully tested by reviewing cards across multiple days/decks, verifying Progress KPIs, daily chart, Review History, Upcoming 14-day chart, Difficult Cards practice session, and Card Timeline spacing graph; creating a custom FSRS preset (`Japanese study`) and assigning it to a deck; updating preferences and personal AI provider key; and restoring a deleted note from Trash with its review history intact.

**Screens Covered (11)**: `08 · Progress`, `08 · Review History`, `08 · Upcoming Reviews`, `08 · Difficult Cards`, `08 · Card Timeline`, `09 · Study preferences`, `09 · FSRS scheduling`, `09 · Account`, `09 · Keyboard shortcuts`, `09 · Trash`, `09 · New FSRS Preset` *(plus `09 · Profile Menu` counted in US1)*.

**Acceptance Scenarios**:

1. **Given** a learner on Progress, **When** they filter by deck (`All decks` or a specific deck) and window (`Last 7 days`, `Last 30 days`, `Last 90 days`), **Then** KPI metrics (`Reviews`, `Recall rate`, `Study time`, `Streak`) and the `Daily reviews` chart update accurately, with navigation to Review History, Upcoming Reviews, and Difficult Cards.
2. **Given** a learner opening Review History, **When** viewing a date or paginating, **Then** each review entry shows timestamp, card label, rating badge (`AGAIN`/`HARD`/`GOOD`/`EASY`), resulting interval, and next review time, and clicking a card opens its Card Timeline.
3. **Given** a learner opening Card Timeline for a card, **When** rendered, **Then** it shows the card's thumbnail, prompt/answer summary, next review highlight, proportional spacing timeline from `New` through each historical rating to `Due`, and active FSRS preset details.
4. **Given** a learner on Difficult Cards (`Rated Again Today`), **When** they click "Practice N cards", **Then** a focused practice session launches containing only those difficult cards; clicking "Edit note" opens that note's editor directly.
5. **Given** a learner in Settings → FSRS Scheduling, **When** they adjust `Desired retention` (70%–100%), `New cards / day`, `Max reviews / day`, or `Relearning steps`, or create a `New preset` cloned from an existing preset and assign it to a deck, **Then** the settings persist; if `Apply to existing cards now` is enabled, existing cards in affected decks have their next due intervals recalculated immediately.
6. **Given** a learner in Settings → Trash, **When** they click "Restore" on a deleted note or deck within 30 days of deletion, **Then** the item, all linked cards, and their historical FSRS states and review logs are restored to their original deck; items older than 30 days are purged permanently along with unreferenced media.
7. **Given** a learner in Settings → Account, **When** they update their display name or avatar photo, configure an optional personal AI provider key, view last sync timestamp, or click "Sign out on other devices", **Then** profile changes persist, saved keys remain masked (never re-displayed in plaintext), and active sessions on other devices are invalidated while keeping the current browser signed in.

---

### Edge Cases

- **Concurrent multi-device reviews**: What happens if the learner reviews cards on Desktop Web and later on the future Mobile App? Each review event carries a unique client event ID and timestamp; duplicate submissions are ignored idempotently, and latest card FSRS state wins while preserving all distinct review logs.
- **Session staleness**: What happens if a note is edited or deleted in another tab while a study session is paused? When resuming, deleted/suspended cards are skipped cleanly and edited card content is refreshed on resume.
- **Zero due cards / All decks archived**: What happens when no cards are due today? Study Today displays the Caught Up state (with next upcoming deck/day info or a prompt to browse/add notes if all decks are empty or archived).
- **FSRS extreme retention settings**: What happens if a learner drags Desired Retention near 70% or 99%+? The slider clamps strictly to `[70%, 99%]` (displayed up to `100%` scale mark with `99%` effective mathematical cap to prevent zero-interval loops) and warns that higher retention increases daily review volume.
- **Deleting a required field or last card template**: Deleting the sole remaining card template of a Note Type MUST be blocked with a clear explanation; deleting a field referenced in a template removes its layout block and flags any broken manual HTML `{{Field}}` placeholders before saving.
- **Unsafe custom HTML/CSS template code**: If a learner enters `<script>`, inline event handlers (`onclick=...`), `javascript:` URLs, or global CSS selectors targeting outside the card container, sanitization strips unsafe constructs and scopes CSS strictly to the card preview/review surface.
- **Malformed CSV/TSV & huge uploads**: Files with invalid encoding, missing headers, oversized files (> 10 MB CSV or > 5 MB individual media), or unsupported file formats are rejected with specific actionable errors before any partial writes occur.
- **AI quota exhaustion or external media provider outage**: If the default AI provider hits its daily free limit or an external image/audio search provider is temporarily unreachable, the UI shows a clear non-blocking fallback notice prompting the learner to switch to their personal AI key, retry later, upload a file, or record audio manually.
- **Trash restore when parent deck was also deleted**: Restoring a note whose original deck is currently in Trash either prompts to restore the parent deck together or restores the note into a recreated/selected active deck so no orphaned notes exist.
- **Kanji Builder word length bounds**: Words with fewer than 1 or more than 8 kanji characters handle slot layout cleanly (enforcing 1–8 target characters and ensuring total tray size `target unique kanji + distractors` remains within 2–12 tiles, defaulting to 8 tiles to match keys `1`–`8`).

## Requirements *(mandatory)*

### Functional Requirements

#### Authentication, Access Control & Onboarding
- **FR-001**: System MUST authenticate learners using Google sign-in as the primary method, and support optional six-digit email verification codes (expiring after 10 minutes with resend and expired-code recovery states) when email sign-in is enabled.
- **FR-002**: System MUST support an optional administrator-configured email allowlist mode that restricts registration/sign-in strictly to approved personal email addresses while keeping the underlying account model multi-user capable.
- **FR-003**: System MUST guide first-time learners through a two-step onboarding flow capturing display name, daily study goal (minutes), daily reminder time + time zone, and initial deck setup (choosing a starter deck, creating an empty deck, or starting file import).
- **FR-004**: System MUST allow learners to sign out of the current session from the Profile Menu or Settings, and invalidate all other device sessions ("Sign out on other devices") from Account Settings while keeping the current session active.

#### Study Queue, Preloaded Sessions & FSRS Scheduling
- **FR-005**: System MUST compute daily due review queues and daily new-card allowances per deck using the standard FSRS spaced-repetition algorithm, respecting each deck's assigned FSRS preset and learner time zone day boundary.
- **FR-006**: System MUST allow learners to override session parameters before starting via Session Options (review count, new card count, ordering between reviews and new cards, and automatic audio playback toggle).
- **FR-007**: When starting or resuming a study session, the system MUST preload the entire session's ordered cards, associated note fields, card layouts/templates, precomputed FSRS next-interval previews for all 4 grades (`Again`, `Hard`, `Good`, `Easy`), and associated media assets up front so card flips and transitions proceed locally without per-card blocking latency.
- **FR-008**: System MUST persist each card rating incrementally and idempotently, updating card FSRS scheduling state, recording an immutable review log entry, and preserving session progress across pauses, reloads, and resumes (`Session Paused` → `Resume Study`).
- **FR-009**: System MUST support undoing the immediately preceding rating within an active session (`Ctrl+Z`), restoring both the card's prior FSRS scheduling state and review history.
- **FR-010**: System MUST support bookmarking/unbookmarking any card during review (`B`), replaying card audio (`R`), pausing the session (`Esc`), flipping question/answer (`Space`), rating (`1`–`4`), and selecting Kanji tiles (`1`–`8`) or Cloze choices (`1`–`4`) via keyboard shortcuts.
- **FR-011**: System MUST present review cards without a horizontal answer-hiding drag slider; attached card imagery MUST function strictly as a question prompt or visual hint, with card transitions controlled via explicit action buttons (`Show answer`, `Check answer`, `Back to question`) and keyboard shortcuts.
- **FR-012**: System MUST display a Session Complete summary upon finishing a session (cards reviewed, study duration, recall count, rating breakdown, and link to cards rated Again) and a Caught Up view on the Study dashboard when zero cards remain due today.

#### Decks, Notes, Note Types & Card Generation
- **FR-013**: System MUST allow learners to create, view, rename, configure options for, archive, restore, and soft-delete decks, displaying per-deck note/card counts, today's queue summary, recently edited notes, and a 7-day upcoming review forecast.
- **FR-014**: System MUST implement a 1-Note-to-N-Cards data model where each Note belongs to a Deck and a Note Type, and automatically generates/synchronizes linked Cards according to that Note Type's active Card Templates (or per-gap/per-label rules for Cloze and Image Occlusion).
- **FR-015**: System MUST ship with 6 built-in Note Types: `Basic`, `Basic (and reversed)` (plus domain preset `Bird vocabulary`), `Basic (optional reversed)`, `Type Answer`, `Cloze`, `Image Occlusion`, and `Kanji Builder`, and allow learners to create unlimited custom Note Types from an existing type or blank scaffold.
- **FR-016**: System MUST provide a Note Browser supporting full search across word/meaning/tags, filtering by Note Type and Tags, sorting (including Last edited), pagination, inline selected-note preview, and bulk operations on multi-selected notes (Move to deck, Add tags, Suspend/unsuspend from reviews, Move to trash).

#### Interactive Card Types & Editors
- **FR-017**: For `Type Answer` cards, the system MUST allow selecting which note field serves as the expected answer, allow live test-typing in the editor, and during review compute and display character-level alignment diffs highlighting missing, incorrect, and extra characters alongside any spelling hint.
- **FR-018**: For `Cloze` notes, the system MUST allow marking multiple numbered gaps in a passage with optional per-gap hints, generating one card per gap, revealing optional hints during review, and supporting an optional 4-choice multiple-choice mode with per-choice explanation feedback (`Cloze Multiple Choice` and `Cloze Choice Feedback`).
- **FR-019**: For `Image Occlusion` notes, the system MUST allow placing multiple numbered callout pins (anchor coordinates + label text) onto an image and toggling `Hide other labels`, generating one card per label where the active label is masked during review and revealed on answer.
- **FR-020**: For `Kanji Builder` notes, the system MUST render ordered target kanji slots and a shuffled/fixed tray of correct + distractor kanji tiles (supporting keys `1`–`8`, click-to-remove, Undo, Reset, and Check answer) and display either `Kanji Answer` (when completely correct) or `Kanji Correction` (highlighting mismatched positions with chosen-vs-expected meaning comparison).

#### Field Management & Template Studio
- **FR-021**: System MUST allow adding, reordering, configuring (`Name`, `Type`, `Required`, `Hide when empty`), and deleting custom fields (`Text`, `Rich text`, `Image`, `Audio`, `Number`, `List`) on any Note Type, showing usage counts across templates and notes and requiring explicit confirmation before destructive field deletion.
- **FR-022**: System MUST provide a visual drag-and-drop Card Layout editor allowing learners to assign fields to Front or Back sides, reorder blocks, customize block appearance (`Style`, `Font`, `Size`, `Background`), add new card templates to a Note Type, and preview rendered cards interactively (`Card Preview`).
- **FR-023**: System MUST provide a raw `HTML / CSS` Template Code editor supporting Mustache-style field interpolation (`{{Field}}`) and conditional sections (`{{#Field}}...{{/Field}}`), field insertion helper, real-time field reference validation, live single/dual-side preview, and strict HTML/CSS sanitization to prevent script injection or style leakage.

#### Import, Export & Backup
- **FR-024**: System MUST support importing notes from CSV and TSV files via a guided workflow: file upload, destination deck & note type selection, interactive column-to-field mapping with sample preview, duplicate detection and skipping, and row-level required-field validation allowing the learner to either pick a new file or skip invalid rows.
- **FR-025**: System MUST support exporting any deck as UTF-8 CSV or as a ZIP archive containing the CSV plus all referenced image and audio files.
- **FR-026**: System MUST allow learners to download a complete portable account backup containing all decks, note types, notes, cards, review history, FSRS presets, and referenced media.

#### AI Assist & Media Discovery
- **FR-027**: System MUST support AI-assisted Kanji distractor generation (categorized by Shape, Meaning, or Radical, with similarity mode selection, distractor count selection, per-candidate pinning across regenerations, tray preview, and undoable apply).
- **FR-028**: System MUST support AI-assisted Cloze multiple-choice distractor generation per gap, returning each distractor's grammatical/contextual explanation (`Why it doesn't fit`), listing excluded valid alternatives, supporting gap-by-gap navigation and choice shuffling, and applying with Undo support.
- **FR-029**: System MUST support both a default zero-cost built-in AI provider and an optional user-configured personal Gemini API key (BYOK), allowing learners to switch providers or fall back automatically when default daily limits are reached; user keys MUST be stored securely and never exposed in plaintext after saving.
- **FR-030**: System MUST provide contextual Image Search ("Find images") pre-populated from the note's word, meaning, and example using free stock photo sources, with card crop adjustment, pagination ("More photos"), local file upload fallback, and chained "Use & find audio" action.
- **FR-031**: System MUST provide Audio Search & Capture ("Find audio") for English (US/UK pronunciations + IPA) and Japanese, supporting word and example-sentence tabs, interactive waveform playback with play/pause, loop, and `0.75×` speed control, free dictionary/TTS lookup, local audio upload, and direct microphone recording, applying with Undo support.

#### Progress Analytics, Settings & Trash
- **FR-032**: System MUST provide a Progress dashboard filterable by deck and date window (`Last 7 days`, `Last 30 days`, `Last 90 days`) displaying Reviews, Recall Rate, Study Time, Streak, and a Daily Reviews bar chart.
- **FR-033**: System MUST provide drill-down Progress views: paginated `Review History`, 14-day `Upcoming Reviews` forecast chart + tomorrow's per-deck breakdown, `Difficult Cards` (cards rated Again today with a one-click focused practice session and Edit Note shortcuts), and per-card `Card Timeline` showing historical spacing intervals from `New` to `Due`.
- **FR-034**: System MUST allow configuring Study Preferences (daily goal, daily reminder time, time zone, toggle for daily reminder notifications, auto-play pronunciation, show keyboard hints) with an English-only interface.
- **FR-035**: System MUST allow creating, editing, and assigning custom FSRS Scheduling Presets per deck (`Desired retention` 70%–100% slider, `New cards / day`, `Max reviews / day`, `Relearning steps`, and optional `Apply to existing cards now` batch recalculation).
- **FR-036**: System MUST retain soft-deleted notes and decks in Trash for 30 days with countdown indicators, allow one-click restoration recovering all linked cards and full FSRS review history, and permanently purge expired items and unreferenced media automatically after 30 days.
- **FR-037**: System MUST display account synchronization status (`Sync complete` + last synced timestamp) in the top bar and Account Settings, and expose all user workflows cleanly so both the desktop web app and a future dedicated native mobile app operate seamlessly against the same user account and data.

### Complete 82-Screen Traceability Matrix (`design/flash-go.pen`)

Every screen in `design/flash-go.pen` maps to its governing User Story and Functional Requirements:

| Page | # | Screen Name | Story | Key FRs | Notes |
|---|---:|---|---|---|---|
| `00 · Get Started` | 1–5 | Welcome, Email Code, First Study Plan, First Deck, Expired Code | US1 | FR-001–003 | Google primary; Email OTP optional/Phase 2 |
| `01 · Study` | 6–11 | Today, Session Options, Session Paused, Session Complete, Caught Up, Resume Study | US2 | FR-005–012 | Full session preload on Start/Resume |
| `02 · Decks` | 12–18 | Deck Library, Deck Details, Empty Deck, Create Deck, Manage Deck, Archived Decks, Deck Options | US3 | FR-013, FR-035–036 | Soft-delete to 30-day Trash |
| `02 · Decks` | 19–23 | Import Notes, Map Columns, Import Complete, Export Deck, Import Error | US7 | FR-024–025 | CSV/TSV + media ZIP export |
| `03 · Notes` | 24–32 | Note Browser, Choose Note Type, Note Types, Create Note Type, New Note, Note Saved, Edit Multiple Notes, Delete Notes, Search Notes | US4 | FR-014–016, FR-036 | Bulk edit & soft-delete |
| `04 · Note Editors` | 33 | Custom Note Editor | US4 | FR-014–015, FR-022 | Visual layout + media fields |
| `04 · Note Editors` | 34–37 | Custom Type Answer, Custom Cloze, Custom Image Occlusion, Custom Kanji Builder Editors | US5 | FR-017–020 | Interactive authoring previews |
| `04b · AI Assist` | 38–46 | AI Image Search, AI Distractors, AI Applied, AI Cloze Choices, Cloze Multiple Choice, Cloze Choice Feedback, English Image Search, English Audio Search, English Media Applied | US8 | FR-027–031 | Default AI + BYOK Gemini; EN & JP audio |
| `05 · Field Management` | 47–53 | Add Field, Manage Fields, Remove Field, Template Code, Card Preview, Add Template, Block Style | US6 | FR-021–023 | Sanitized Mustache HTML/CSS |
| `06 · Flashcard Review` | 54–67 | Field Notes, Basic, Basic (reversed), Basic (optional reversed), Basic (type in answer), Cloze, Image Occlusion, Photo Recall, Basic Question, Reverse Question, Forward Question, Listen and Type, Cloze Question, Masked Image | US2, US5 | FR-007–011, FR-017–019 | **No drag slider**; image acts as prompt/hint |
| `07 · Kanji Practice` | 68–70 | Kanji Builder, Kanji Answer, Kanji Correction | US5 | FR-010, FR-020 | Keys `1`–`8`, Undo/Reset, gloss diff |
| `08 · Progress` | 71–75 | Progress, Review History, Upcoming Reviews, Difficult Cards, Card Timeline | US9 | FR-032–033 | Deck & range filters + focused practice |
| `09 · Settings` | 76–82 | Study preferences, FSRS scheduling, Account, Keyboard shortcuts, Trash, New FSRS Preset, Profile Menu | US1, US7, US9 | FR-004, FR-026, FR-029, FR-034–037 | Adds AI Provider Key section in Account |

### Key Entities *(include if feature involves data)*

- **UserAccount**: Represents a registered learner with profile attributes (display name, email, avatar media reference), onboarding completion flag, study preferences (daily goal minutes, reminder time, reminder enabled, time zone, auto-play audio, keyboard hints), AI provider preference (default vs. personal key with encrypted key material), and last sync timestamp.
- **FSRSPreset**: A reusable spaced-repetition configuration belonging to a learner (name, desired retention target, daily new card limit, daily max review limit, relearning steps, and standard FSRS weight parameters).
- **Deck**: A named vocabulary collection owned by a learner, linked to a default Note Type and an FSRS Preset, with lifecycle status (`active`, `archived`, `trashed`), deletion timestamp (for 30-day Trash retention), and summary counts.
- **NoteType**: A schema defining ordered custom **FieldDefinitions** (name, type, required flag, hide-when-empty flag) and one or more **CardTemplates** (name, visual Front/Back layout blocks with block styling metadata, optional custom HTML/CSS Mustache templates, and interactive mode metadata such as `basic`, `type_answer`, `cloze`, `image_occlusion`, `kanji_builder`).
- **Note**: A single vocabulary item belonging to a Deck and NoteType, holding field values (text, rich text, numbers, lists, media asset references, Cloze gap definitions + optional multiple-choice distractors/explanations, Image Occlusion pin coordinates/labels, or Kanji distractor lists), user tags, and Trash metadata.
- **Card**: An individually scheduled review unit derived from a Note + CardTemplate (or specific Cloze gap index / Image Occlusion label index), holding FSRS memory state (`state`, `due`, `stability`, `difficulty`, `elapsed_days`, `scheduled_days`, `reps`, `lapses`, `last_review`), suspended flag, bookmarked flag, and Trash state inherited from its Note/Deck.
- **StudySession**: An active, paused, or completed review session capturing target deck (or difficult-cards subset), session options, ordered queue of card IDs, current cursor index, reviewed card count, elapsed study time, per-rating breakdown counts, and last undoable review pointer.
- **ReviewLog**: An immutable historical record of a single card rating (idempotent review event ID, card ID, note ID, deck ID, rating `Again`/`Hard`/`Good`/`Easy`, review duration, prior and resulting FSRS states/intervals, timestamp) powering Progress analytics, Review History, streaks, and Card Timelines.
- **MediaAsset**: An uploaded, recorded, or fetched image or audio file owned by a learner (kind, media format, byte size, original filename, optional IPA/accent/duration/waveform metadata, crop metadata, and reference count/orphan status for cleanup).
- **DailyStats**: Aggregated per-day, per-deck study rollups (review count, recalled count, Again count, study seconds) enabling fast Progress KPI and chart queries without scanning full review history.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A first-time learner can sign in, complete the 2-step study plan setup, pick a starter deck, and start reviewing their first card in under 2 minutes.
- **SC-002**: Once a study session starts, flipping a card, submitting a rating, and advancing to the next card completes visually in under 100 milliseconds (zero blocking network wait between preloaded cards).
- **SC-003**: 100% of completed ratings remain preserved after pausing a session, closing the browser, or switching to another device, and resuming always returns the learner to the exact next unreviewed card.
- **SC-004**: FSRS interval calculations produce identical due dates and stability/difficulty transitions across the web app and any future companion mobile app for the same sequence of ratings.
- **SC-005**: Importing a 500-row CSV/TSV file with column mapping, duplicate detection, and row-error reporting completes in under 10 seconds with 100% accurate reporting of added, skipped-duplicate, and invalid rows.
- **SC-006**: Exporting a deck with 100 media-backed notes into a ZIP archive produces a valid archive containing all CSV rows and every referenced media file with zero missing assets.
- **SC-007**: Restoring any soft-deleted note or deck from Trash within 30 days recovers 100% of its linked cards and historical FSRS scheduling intervals without resetting card progress.
- **SC-008**: 100% of all 82 designed screens in `design/flash-go.pen` (adjusted only to omit the horizontal review drag slider) are covered by implemented flows, acceptance criteria, and visual design parity checks.
- **SC-009**: AI distractor generation (Kanji and Cloze) returns usable structured suggestions in under 5 seconds under normal provider conditions and gracefully degrades to manual editing or alternative provider selection if quota or connectivity fails.
- **SC-010**: For personal daily study workloads (up to 500 reviews/day, 10,000 cards, 5 GB of media), recurring monthly cloud hosting cost remains $0.00 within permanent Always Free tier bounds.

## Assumptions

- **English-Only Interface**: All UI labels, system messages, and onboarding prompts are authored exclusively in English; learners may store multilingual vocabulary content (especially English and Japanese with full Kanji/Hiragana/Katakana and IPA support) inside note fields.
- **Desktop-First Web Experience**: The web interface is optimized for desktop viewports (`1280px–1440px+`); phone-based mobile study will be built separately as a dedicated native mobile app consuming the same account data and scheduling service.
- **Online Connectivity with Session Preloading**: Learners have internet connectivity when opening the app, starting/resuming a session, and syncing ratings; full offline database synchronization is out of scope for v1, while session preloading eliminates mid-session latency.
- **Personal-Scale Default with Multi-User Isolation**: The primary user is the project owner (optionally protected by an email allowlist), while all user data remains strictly isolated per account so friends or additional accounts can be enabled later without redesign.
- **Starter Decks Content**: The two starter decks shown on Setup Step 2 (`English in Motion` and `Everyday Japanese`) will be seeded with curated sample vocabulary sets (demonstrating Basic, Reversed, Type Answer, Cloze, Image Occlusion, and Kanji Builder cards) rather than requiring hundreds of copyrighted third-party cards on day one.
- **Daily Reminders**: Daily study reminders use browser notification/reminder cues or scheduled notification hooks in Phase 1–4 rather than requiring paid transactional email delivery; email-based reminders and six-digit email verification codes are structured as optional pluggable channels.
- **Design Assets Availability**: The brand logo (`flash-go-0ea6474f.png`), procedural paper shader (`field-page.glsl`), and sample illustrations are already present in `design/flash-go-assets/`.
