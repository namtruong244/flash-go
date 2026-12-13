# Field Notes · desktop UI review

For the follow-up browser run after the control and relearning fixes, see the [82-frame screen-by-screen report](screen-by-screen-qa.md). This page below records the earlier implementation review.

**T082 / SC-008 remains open.** There are 82 application frames on 11 pages, all 1440 × 960, plus a 175 × 56 logo asset (`rW7F2`). A row here means a frame was identified and inspected, **not** that the design passed. Compare the [design](../design/flash-go.pen), [story matrix](../specs/001-flash-go-app/spec.md), [tasks](../specs/001-flash-go-app/tasks.md), [test journeys](../specs/001-flash-go-app/quickstart.md), and [implementation ledger](implementation-review.md).

## Method and limits

- `python3 tools/audit-design.py` prints top-level frame geometry and text from the actual Pencil JSON. `python3 tools/audit-design.py --check` checks each expected ID and title exactly once in this review. It does not render Pencil, drive a browser, or certify visual fidelity.
- Independent QA used a local copy of the web client, TypeScript + Vite build, Playwright with Chromium 158 and a 1440 × 960 CSS viewport. The development server proxied to an isolated, empty Go API with local authentication and in-memory storage. Browser exercises included DOM/text and bounding-box checks, captures and selected screenshot inspection. No production data, credentials, cloud deployment or external AI/media requests. Local QA trajectories are described here; the [browser suite](../frontend/tests/e2e/) in the repository is a separate reproducible subset.
- **Local** = implementation evidence in that browser with the local API. **Fixture** = UI rendered with a specific stubbed HTTP response or preloaded card, not a service check. **Missing** marks a design element or behavior not found in the reviewed snapshot; **unchecked** means the action or external dependency was not validated. Cells describe the action exercised, not blanket acceptance of the whole screen. Names refer to files/functions below [frontend/src/features](../frontend/src/features) unless noted.
- This is a development snapshot, not a golden-image suite. Some routes were loaded directly. Real Google/Cognito and OTP delivery, device changes, R2/CDN data, Workers AI/Gemini quotas, physical microphone capture, p95 latency, and non-Chromium browsers remain unchecked. The intentionally removed horizontal review slider is **not** a defect (FR-011).

## High-impact observations

1. **Regression found and retested:** in Chromium 158 the navigation effect returned the Promise from `window.scrollTo`; React failed on navigation to review. The block-bodied effect in [AppShell](../frontend/src/app/AppShell.tsx) allowed the session to start and navigation to finish without the previous error.
2. **Geometry is close in some places, not equivalent overall.** For example, the Welcome account panel matched the design’s `x=72 y=132 1296×758`; Today’s hero measured `72,243 1296×410` vs `72,248 1296×423`; Basic review’s folder measured `72,169 1296×543` vs `72,169 1296×556`. The Progress chart and reports initially stacked. After the [desktop CSS adjustment](../frontend/src/qa-layout.css), their panels measured 785×453 and 487×453 side by side, with the designed 24px gutter, at y=441 vs y=440 in the drawing.
3. **Image-backed review controls retested.** Initially the ratings ended at y=975 for occlusion and 966 for Photo Recall, below the 960px viewport. After constraining image height and sizing the pin canvas to the visible image, the rating strip and both Progress panels fit in the following Chromium runs. The two review cases used `generated-1.png` and short text. Long labels, other aspect ratios and the full matrix of resolutions remain unchecked. Editor forms often still required scrolling to reach preview/actions.
4. **Do not infer completeness from a successful load.** Keep separate checks for advanced template use, combined Undo behavior, FSRS retention bounds, and end-to-end provider paths. The authentic review session used eight cards created via the local API, while the image-backed review samples used fixture media.

| CSS viewport | Rating bottom, both image modes | Visible image and pin canvas | Progress reports bottom (7d and 90d) |
|---|---:|---:|---:|
| 1440 × 960 | 917 | 525 × 392 | 894 |
| 1280 × 800 | 757 | 375 × 280 | 785 |
| 1280 × 720 | 677 | 268 × 200 | 701 |

## Frame evidence

68 rows have local API/UI evidence and 14 rows depend on fixtures. The counts are **not** acceptance or parity scores.

### 00 · Get Started

US1 · T020 · FR-001–003 · onboarding/Onboarding.tsx

| Frame ID | Design title | Evidence | Interaction and review boundary |
|---|---|---|---|
| `XwrHV` | Welcome | Local | Welcome: Google control and optional email form; used local development sign-in. Google and unauthorized allowlist flow unchecked. |
| `NguXN` | Email Code | Fixture | Welcome: requested fake OTP and filled six digits. One input rather than six boxes; missing 10-minute copy. |
| `RggwB` | First Study Plan | Local | Onboarding: entered Minh, 10-minute goal, 08:00 and Vietnam time zone, then continued. |
| `ydA1G` | First Deck | Local | Onboarding: selected English in Motion → Study. Japanese, empty and import actions present; first-run versions unchecked. Starter counts differ from artwork. |
| `ATXuz` | Expired Code | Fixture | Simulated 410: exact expired-code notice appeared. Used another email; resend delivery unchecked. |

### 01 · Study

US2 · T028–029 · FR-005–012 · study/

| Frame ID | Design title | Evidence | Interaction and review boundary |
|---|---|---|---|
| `M0pyC` | Today | Local | StudyDashboard: English in Motion, 4 available cards and duration, Start review and options. No second deck in fixture. |
| `Y2HLBl` | Session Options | Local | Options: review/new counts, order, autoplay; started via count button. Observed one POST to /study/sessions before first question. |
| `mASWk` | Session Paused | Local | ReviewRunner: Esc after rating opened pause dialog. Finish later returned to Study. Missing elapsed-time label in dialog. |
| `AmRP8` | Session Complete | Local | SessionComplete: 4 cards, elapsed time, recall 3/4, rating counts and revisit link. Link goes to today's Difficult cards, not necessarily just this session. |
| `dKe8c` | Caught Up | Local | StudyDashboard: completed the daily queue with no remaining allowance; tomorrow count, time and streak shown. |
| `Z53jmV` | Resume Study | Local | StudyDashboard: 1 of 4 reviewed survived reload; resumed at card 2 and used B to bookmark. No displayed minutes remaining. |

### 02 · Decks

US3 and US7 · T036–037, T062 · FR-013, 024–025, 035–036 · decks/

| Frame ID | Design title | Evidence | Interaction and review boundary |
|---|---|---|---|
| `IM2Sm` | Deck Library | Local | DeckLibraryPage: count, cover, study action and library tools; first deck card measured 420×480 vs 420×505 in design. |
| `h3wAs` | Deck Details | Local | DeckDetailPage: opened English in Motion, inspected queue, recently edited rows and next-seven-days chart. |
| `bQF1X` | Empty Deck | Local | DeckDetailPage: Travel phrases opened empty with Add first note and Import. Recent and forecast sections still shown. |
| `X2HE1` | Create Deck | Local | DeckForm: created Travel phrases with default type and preset. |
| `g5Cavf` | Import Notes | Local | ImportExportModals: selected UTF-8 travel.csv. Deck fixed by entry point. TSV via browser unchecked. |
| `QjePp` | Map Columns | Local | ImportExportModals: Front/Back mapped from header names with first-row examples. Custom remapping not exercised. |
| `l99QHz` | Import Complete | Local | ImportExportModals: 3 notes/3 cards imported, 1 duplicate and 2 invalid rows skipped. Opened resulting deck. |
| `xLdoI` | Manage Deck | Local | Manage: More → options, export, archive or Trash. Used archive and export. Rename resides under options. |
| `rD6U9` | Export Deck | Local | ImportExportModals: downloaded deck ZIP. Archive integrity checked; contained English-in-Motion.csv. This deck had no R2 attachments. |
| `H6bQSL` | Archived Decks | Local | Archived: archived Travel phrases, restored it to active library, confirmed empty archive. |
| `rB3R9` | Deck Options | Local | DeckForm: opened name/type/preset settings. Did not change assignment; no direct FSRS settings link in inspected dialog. |
| `jrgrr` | Import Error | Local | ImportExportModals: row-level Front/Back errors, Skip 2 rows, completion. Replacing file requires returning to mapping. |

### 03 · Notes

US4 · T042–044 · FR-014–016, 036 · notes/

| Frame ID | Design title | Evidence | Interaction and review boundary |
|---|---|---|---|
| `yRwrN` | Note Browser | Local | NoteBrowserPage: viewed three imported notes with filters, sortable order and pagination controls. Multi-page pagination unchecked. |
| `i16XG` | Choose Note Type | Local | NoteEditorPage: opened type picker from current type. A modal replaces the illustrated standalone selection page. |
| `Kn5x8` | Note Types | Local | NoteTypesPage: table, built-in/custom labels and links into studio. Fields and layout share one management entry. |
| `m9hq0` | Create Note Type | Local | NoteTypesPage: created Personal birds from blank; opened studio. Clone-from and reverse toggles present, not exercised here. |
| `H6brFz` | New Note | Local | NoteEditorPage: filled Basic Front and Back, opened image and audio panels, saved a new note. |
| `fBXjG` | Note Saved | Local | NoteEditorPage: on retest, saved Basic (and reversed), clicked View cards in toast and found both linked cards. |
| `At1xP` | Edit Multiple Notes | Local | NoteBrowserPage: selected three rows and opened move/tag/suspension controls. Did not submit bulk updates here. |
| `J1rMsb` | Delete Notes | Local | NoteBrowserPage: moved 3 notes to Trash and confirmed no matches. After correction the retest confirmed 3 selected notes and 4 linked cards before deletion. |
| `MS45S` | Search Notes | Local | NoteBrowserPage: searched for where, opened side preview and saw Edit note. Retest showed 2 linked cards for perch and View cards. |

### 04 · Note Editors

US4 and US5 · T044, T047–051 · FR-014–020, 022 · notes/NoteEditorPage.tsx and notes/editors/Specialized.tsx

| Frame ID | Design title | Evidence | Interaction and review boundary |
|---|---|---|---|
| `C5IGWu` | Custom Note Editor | Local | NoteEditorPage + Studio: filled Front/Back with live layout. Exact Bird vocabulary layout including photo/audio/memory cue unchecked. |
| `vi1VQ` | Custom Type Answer Editor | Local | NoteEditorPage + Diff: tested fluter against flutter in editor. Template field selector exists in Studio; changing it end to end unchecked. |
| `V8PV4Q` | Custom Cloze Editor | Local | ClozeEditor: selected dived → Add gap, hints and multiple-choice controls. Generic template preview is not the designed gap simulation. |
| `EM3Jd` | Custom Image Occlusion Editor | Fixture | OcclusionEditor + Pins: selected local fixture image, placed a pin, set label. Real R2 save, multi-pin dragging unchecked. |
| `g07Bz` | Custom Kanji Builder Editor | Local | KanjiEditor: typed 自転車 and bicycle, opened AI suggest. Tray preview differs from illustrated editor. |

### 04b · AI Assist

US8 · T067–070 · FR-018, 027–031 · ai-assist/, notes/ and study/cards/

| Frame ID | Design title | Evidence | Interaction and review boundary |
|---|---|---|---|
| `PQoOY` | AI Image Search | Fixture | ImageSearchPanel: opened from Kanji; separately selected a fixture image in shared search, zoom and crop controls. Pexels results unchecked. |
| `FJ2Gy` | AI Distractors | Fixture | KanjiSuggestions: rendered 5 candidates and target pairings; pinned 白 then applied. Live regeneration and illustrated forks unchecked. |
| `PlYlL` | AI Applied | Fixture | Applied distractors, observed toast and invoked Undo. Missing a single combined tiles-plus-photo action. |
| `ClQbQ` | AI Cloze Choices | Fixture | ClozeSuggestions: retested the new dialog with three generated choices, reasons and an excluded alternative. Invoked Apply choices and Undo. |
| `v3GhJ` | Cloze Multiple Choice | Local | ClozeCardView: four choices in unshuffled mode from locally authored payload. Key 2 selected wrong option. |
| `SzcUP` | Cloze Choice Feedback | Local | ClozeCardView: displayed selected distractor rationale and enabled FSRS grading after the pick. |
| `bi2Af` | English Image Search | Fixture | ImageSearchPanel: prefilled from perch, selected fixture image, clicked Use & find audio; local photo instead of real CDN. |
| `rY3Pd` | English Audio Search | Fixture | AudioSearchPanel + Waveform: simulated US recording, Play, Loop and 0.75×. Physical mic, UK/JP results and provider CORS unchecked. |
| `RmBdC` | English Media Applied | Fixture | NoteEditorPage: applied image then audio to draft. Retest showed the combined Undo action. Restoring old media values was not checked. |

### 05 · Field Management

US6 · T055–057 · FR-021–023 · studio/

| Frame ID | Design title | Evidence | Interaction and review boundary |
|---|---|---|---|
| `AlaDV` | Add Field | Local | ManageFields: created Memory cue field on a custom type. Add dialog lacks the design's integrated placement preview. |
| `mGZtb` | Manage Fields | Local | ManageFields: opened settings with name/type, Required, Hide when empty, note/template counts. Reordering not tested here. |
| `tWHVi` | Remove Field | Local | ManageFields: opened Remove Memory cue and cancelled; warning included usage count. No destructive action performed. |
| `KarMq` | Template Code | Local | TemplateCode + TemplatePreview: changed Front code to bold Front reference, live output. Cross-browser Shadow DOM and safety review still separate. |
| `UY3zw` | Card Preview | Local | Studio: retested interactive preview after correction. Show back, Show front, Next and Previous worked with a reversed type. |
| `v6dDZ3` | Add Template | Local | Studio: opened Add template. Copies current template before separate edits rather than choosing fields inline. Save unchecked here. |
| `s1Up9U` | Block Style | Local | Studio: opened Field appearance from Front block, with style, font, size and background controls. Save/reload unchecked here. |

### 06 · Flashcard Review

US2 and US5 · T029–030, T048–050 · FR-007–011, 017–019 · study/ReviewRunner.tsx and study/cards/

| Frame ID | Design title | Evidence | Interaction and review boundary |
|---|---|---|---|
| `vVDq9` | Flash Go — Field Notes | Fixture | BasicCardView: photo-backed answer with bookmark, return and ratings. Not an exact reproduction of the illustrated vocabulary example. |
| `E3X1Q` | Basic | Local | BasicCardView: Space revealed answer and four preview intervals. Keyboard grade and Ctrl+Z restored the previous card. |
| `RkFD0` | Basic (and reversed card) | Local | BasicCardView: revealed hover from its English definition, second of two cards. Rated independently. |
| `OPLOy` | Basic (optional reversed card) | Local | BasicCardView: revealed perch meaning with optional reverse enabled. Also reviewed reverse sibling. |
| `zG3Qa` | Basic (type in the answer) | Local | TypeAnswerCardView + Diff: Enter returned flut_er vs flutter, missing character highlighted and double-t hint displayed. |
| `B55hF` | Cloze | Local | ClozeCardView: revealed first gap inline after using hint, then rated. No image in this fixture. |
| `TGeKD` | Image Occlusion | Fixture | ImageOcclusionCardView: revealed Wing for label 2 with SVG leader lines. Rating strip fits on retest; see dimensions above. |
| `MNabs` | Photo Recall | Fixture | BasicCardView: photo prompt, explicit Show answer and no horizontal slider. Used local supplied artwork. |
| `pSnoh` | Basic Question | Local | BasicCardView: viewed a starter word with hidden meaning and explicit reveal. Pronunciation/IPA not shown by this text-only seed. |
| `qyAgC` | Reverse Question | Local | BasicCardView: reverse template prompted with a definition, not the answer word. |
| `vmhXT` | Forward Question | Local | BasicCardView: forward word prompt, 1 of 2 cards for the optional reversed type. |
| `y9gg1` | Listen and Type | Local | TypeAnswerCardView: typed fluter in answer field and pressed Enter. Actual pronunciation playback not verified in this session. |
| `E3JxAC` | Cloze Question | Local | ClozeCardView: target dived hidden in sentence; Show hint used before reveal. |
| `qkfOB` | Masked Image | Fixture | ImageOcclusionCardView + Pins: active label masked with ?, other labels hidden, photo and two pin badges. |

### 07 · Kanji Practice

US5 · T051 · FR-010, 020 · study/cards/KanjiBuilderCardView.tsx

| Frame ID | Design title | Evidence | Interaction and review boundary |
|---|---|---|---|
| `F9v7f` | Kanji Builder | Local | 8-tile fixed tray; selected via number keys and undid one tile. Tray inside the folder differs from the separate design bar. |
| `SwWMw` | Kanji Answer | Local | Entered 1, 2, 3 → Check answer → correct 自転車. Returned to question for a second attempt. |
| `y66Lb` | Kanji Correction | Local | Reset and entered 4, 2, 3. Saw correction 白 white → 自 self and rated. |

### 08 · Progress

US9 · T075 · FR-032–033 · progress/Progress.tsx

| Frame ID | Design title | Evidence | Interaction and review boundary |
|---|---|---|---|
| `COs0z` | Progress | Local | Progress: 4 reviews, 75% recall, time, streak and bars. Switched to 90 days. Retested the corrected two-column layout; see dimensions above. |
| `G7OrO3` | Review History | Local | HistoryList: viewed recent reviews and followed Card timeline. More than one page not tested here. |
| `BhRaV` | Upcoming Reviews | Local | Upcoming: next 14 days chart and tomorrow count. Empty tomorrow data; populated breakdown unchecked. |
| `GHf5C` | Difficult Cards | Local | Difficult: Again card, Practice, Edit note and timeline links visible. Focused practice start unchecked in this pass. |
| `Vsvkl` | Card Timeline | Local | HistoryList: card-specific New → interval → Due strip with review row. Missing labeled date axis and scheduling settings link from design. |

### 09 · Settings

US1, US7 and US9 · T021, T076 · FR-004, 026, 029, 034–037 · settings/Settings.tsx and ProfileMenu.tsx

| Frame ID | Design title | Evidence | Interaction and review boundary |
|---|---|---|---|
| `YLabx` | Study preferences | Local | Account in study mode: goal, reminder, zone, language, auto-play and keyboard hints. Scheduled reminder delivery unchecked. |
| `nAag3` | FSRS scheduling | Local | Scheduling + PresetForm: inspected day limits, relearning steps and apply-existing option. 70–99% matches scheduler guard but differs from 100% design endpoint. |
| `i1orUD` | Account | Local | Account: inspected profile, key control, sync timestamp, other-device action; downloaded account ZIP with valid account.json archive entry. Live BYOK unchecked. |
| `wqj3k` | Keyboard shortcuts | Local | Settings: opened shortcut reference including Space, ratings, Cloze choices, Kanji numbers and Undo. |
| `t4m95` | Trash | Local | Trash: confirmed countdown and restored each of three imported notes; empty state returned. This browser run did not age the objects. |
| `hXhB3` | New FSRS Preset | Local | Scheduling: opened new preset from current preset with deck assignment controls. Save and recalculation unchecked in this pass. |
| `W5pAv` | Profile Menu | Local | ProfileMenu: opened from avatar, verified links and sign-out back to Welcome. |
