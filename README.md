# Flash Go · Field Notes

Flash Go is a desktop-first vocabulary notebook and spaced-repetition app. Its React frontend and Go API use the same versioned contract intended for future native clients. This is an implementation branch, not a production deployment.

- [Feature specification](specs/001-flash-go-app/spec.md)
- [Design source](design/flash-go.pen)
- [API contract](specs/001-flash-go-app/contracts/openapi.yaml)
- [Infrastructure and deployment runbook](infra/README.md)
- [Implementation and review ledger](docs/implementation-review.md)

## Run locally

Install Go 1.25 or later, Node.js 22 or later, and pnpm. In the first terminal:

    cd backend
    FLASH_GO_DEV_AUTH=1 go run ./cmd/server

In a second terminal:

    cd frontend
    pnpm install --frozen-lockfile
    pnpm dev

Open **http://localhost:5173** and click **Continue locally**. This mode is loopback-only and uses a separate development identity. Never enable it in a deployed build. Data is in memory by default. Set FLASH_GO_LOCAL_DATA to a private directory for persistent local storage, or follow the infra runbook to use DynamoDB Local.

Google OAuth, recent media search, R2 upload and AI require provider configuration; local development does not simulate those services. Local exports without R2 are size-limited. Email-code sign-in is optional and disabled by default.

## Try the seeded demo without logging in

Install the frontend dependencies, then run the demo from the repository root:

    (cd frontend && pnpm install --frozen-lockfile)
    ./scripts/demo.sh

Open **http://127.0.0.1:5173**. It opens directly into a sample account with English and Japanese decks, varied cards, review history, an archived deck and a note in Trash. AI uses deterministic fixtures. By default, the demo does not call live media providers: the search API has named fixtures for regression tests, but Find audio never presents its test tone as a pronunciation. To test the public English dictionary without login, run `FLASH_GO_DEMO_LIVE_DICTIONARY=1 ./scripts/demo.sh`: searches send the exact text to Free Dictionary API, use no API key and never call cloud TTS. The device voice, if installed for the language, only plays a preview and cannot be attached as a recording. Uploads and app data are held in memory. Restart the demo to reset the data. This mode is loopback-only, cannot use a real database, cannot run on Lambda, and is not included in the deployed frontend.

Run the no-login Playwright suite with the demo servers stopped:

    (cd frontend && pnpm exec playwright install chromium && pnpm test:demo)

See the [seeded demo QA report](docs/demo-qa.md) for findings, fixes and verification boundaries.

## Create flashcard images in Gemini web

Open the note editor's **Add image → Copy prompt**. Flash Go drafts the prompt with your Gemini text API key from **Settings → Account → AI assist**. If the provider is unavailable, quota is exhausted, or no key is set, it copies a local prompt instead. Copying a finished Gemini prompt again does not make another request in that dialog. The seeded demo does not call Google. Use a Free Tier project if you do not want to incur Gemini API costs.

Create the image on Gemini web. Paste the image bytes or a readable direct Google image link into Flash Go, or choose **Upload instead**. Chat links and images that require private access cannot be imported by link. The direct-link reader uses the browser only, with no credentials or server relay. The crop selection outlines the source pixels, while the study preview displays the exact file that will be uploaded. The note editor and study card fit uploaded images without a second crop.

## Compose notes for your existing Anki Desktop collection

The **Anki** tab (/anki) runs on a local Vite development origin only, not the hosted app. It does not need a Flash Go deck. Study and sync in Anki as usual.

1. Install [AnkiConnect](https://ankiweb.net/shared/info/2055492159) in Anki Desktop, restart Anki, and open the desired profile. Use a current release supporting the [v6 actions](https://github.com/FooSoft/anki-connect/blob/master/API_LEGACY.md) `getActiveProfile` and `canAddNotesWithErrorDetail`. Start with a disposable profile or test deck.
2. For sample AI results, run the seeded demo above. For live suggestions, use normal local mode (not the demo). With **in-memory storage only**, the API may use a temporary encryption key:

        cd backend
        FLASH_GO_DEV_AUTH=1 AES_KEY="$(openssl rand -base64 32)" go run ./cmd/server

   If you use persistent storage instead, keep the same private 32-byte base64 AES_KEY across restarts. Never commit it. Run Vite in another terminal with `cd frontend && pnpm dev --host 127.0.0.1`; use **Continue locally** and complete onboarding. Configure a Gemini API key under Settings → Account → AI assist if wanted. No provider key is required for manual notes.
3. Open [the local Anki tab](http://127.0.0.1:5173/anki) and click **Connect to Anki**. Access goes directly from the browser to `http://127.0.0.1:8765/`. Only approve the specific trusted local origin if prompted. AnkiConnect permissions can cover more than adding notes; do not allow wildcard origins or expose AnkiConnect to the LAN. A configured AnkiConnect API key goes in the separate password field, not Gemini settings. This tab retains it in memory until disconnection or navigation.
4. Select the Anki deck and note type. Check suggested roles for the actual fields (in Anki order), assign manual or empty fields as desired and **Save mapping**. Mappings, not draft values, are stored in this browser by Flash Go user, Anki profile and model ID. **Refresh Anki** after field changes: exact names remain mapped; new or renamed fields require review. A renamed field is never matched by position.
5. Enter a word or phrase; optionally supply context and choose a sense. AI Suggest sends only the term and context to the configured text provider. It fills empty meaning, IPA and example roles only. The demo has local samples for bat, come across, keep up and hello. Image prompt generation can separately include the meaning and example. Image crop, audio upload and recording can be attached locally without R2. Dictionary audio requires provider access and browser permission to read the clip; upload or record if the provider blocks it. Maximum 5 MiB per attachment, 20 MiB combined.
6. Review the **field values** (not a simulation of your custom card HTML). **Send to Anki** checks the destination, fields and duplicates before adding one new note, including media. Anki normally checks duplicates by the first field, not the field mapped to Word. **This writes to real Anki even in demo mode.** It does not modify existing notes, templates or study history, or run a sync. Anki generates cards using your existing templates, including any template deck overrides. Text is escaped, with line breaks preserved; enter cloze notation yourself when a custom type requires it. If a save cannot be confirmed, inspect Anki's Browser before retrying.

### Anki Kanji tiles

- Select **Modern Kanji Model** and confirm the mapping: **TargetWord → Word or phrase**, **Reading → Japanese reading**, **DistractorJSON → Kanji tile pool**. Keep **Full tile pool** and **JSON array** for this template. Map your existing Meaning, Image and Audio fields as usual.
- For `売り場` with reading `うりば`, enter distractors such as `揚 湯 陽` or click the shape suggestions. Preview: `["売","り","場","揚","湯","陽"]`. The answer contributes every occurrence, including kana and repeats; distractors matching an answer or another distractor are left out. Invalid characters block sending. The composer shows the stored order; your Anki template shuffles and grades it.
- Shape suggestions work offline for a small set of known lookalikes. In normal local mode, **Suggest similar kanji** also asks the configured Flash Go AI provider for shape suggestions. Only the distinct target kanji are submitted. Review each suggestion before adding it. Manual entry works for all supported Japanese words even without AI, including kana-only words, up to 24 total tiles per note.
- For a different template, explicitly select the tile field's **Full tile pool** or **Distractors only** and the separator the template expects. These options are saved per profile, note type and exact field name. A renamed field must be mapped again; the composer does not inspect or rewrite card templates. Your original study process stays in Anki.

The focused Chromium test uses the real local Go and Vite servers, intercepts AnkiConnect, and writes no live notes:

    cd frontend
    pnpm exec playwright test --config=playwright.demo.config.ts anki-connect.spec.ts anki-kanji.spec.ts


## Verify

    (cd backend && go vet ./... && go test -race ./...)
    (cd frontend && pnpm typecheck && pnpm test && pnpm build)
    python3 -m pip install PyYAML jsonschema
    python3 tools/verify_openapi.py
    ./infra/scripts/build-lambdas.sh

The contract suite runs an isolated API and checks protected routes, core responses and unavailable-provider behavior. See the runbook for DynamoDB Local, CI and deployment.

## Before deploying

- Review a Terraform plan with current provider credentials and verify live OAuth, R2, AI and CDN behavior with a test account. Never commit real tokens, environment files, or Terraform state.
- Free tier allowances may change and are often shared with other workloads. Confirm current provider terms and configure a budget alert. No cloud provision or zero monthly bill is guaranteed.
- DynamoDB reads use a revision-fenced tenant partition. Index keys are projected, but not all hot reads are index-backed. Benchmark latency and capacity before relying on the production targets.
- DynamoDB imports and note bulk updates use resumable batches. Retry with the same options, payload and idempotency key within seven days after an interruption. Each note and its cards change together. A deck transition is visible immediately, while a durable marker lets maintenance finish the sparse index update if interrupted.

### Flash Go app icons

The web app uses the supplied three-card lightning artwork in `frontend/public/icons/`.
The header uses the transparent mark resized to 126 px for its 42 px slot; the browser
gets the supplied multi-size favicon, and home-screen shortcuts use the Apple touch
icon or the web manifest's regular and maskable images. The manifest paths are relative
so the same assets can be served from a subdirectory. This repo has no native Xcode or
Android app target, so native launcher/store assets are not bundled into the web app.
The old logo in `design/` remains unchanged as part of the original Pencil reference.

### Web app feedback

See [loading, skeletons and motion](docs/loading-motion.md) for the first-paint,
slow-request and reduced-motion checks.
