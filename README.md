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

Open **http://127.0.0.1:5173**. It opens directly into a sample account with English and Japanese decks, varied cards, review history, an archived deck and a note in Trash. AI uses deterministic fixtures. Live media providers are never called in the demo: try `bird` for a sample photo or a labelled test tone (not pronunciation). Other queries without a built-in sample show no matches. Uploads and app data are held in memory. Restart the demo to reset the data. This mode is loopback-only, cannot use a real database, cannot run on Lambda, and is not included in the deployed frontend.

Run the no-login Playwright suite with the demo servers stopped:

    (cd frontend && pnpm exec playwright install chromium && pnpm test:demo)

See the [seeded demo QA report](docs/demo-qa.md) for findings, fixes and verification boundaries.

## Create flashcard images in Gemini web

Open the note editor's **Find images → Gemini image workflow**. Check the word, intended meaning, example, and style, then choose **Draft with Gemini** or **Use local template**. For a live draft, save your own Gemini API key under **Settings → Account → AI assist**. The feature calls the `gemini-3.5-flash-lite` **text** model once per explicit draft action; it never calls a paid image-generation model. An API key on a Free Tier project is subject to Google's text limits. The seeded demo uses a local fixture and never calls Gemini.

Copy the editable prompt to Gemini web, and attach your style reference there if you have one. Back in Flash Go, paste a readable direct Google image link, paste the image itself, or upload a PNG/JPEG/WebP up to 5 MB. A Gemini chat/share link is not a direct image. The link reader uses the browser only, accepts the supported Google image host, does not send cookies, and does not bypass CORS or private access. Review the image, adjust the crop, and click **Use image** to store it and attach it. The app does not sign into Gemini web or retain the pasted source link.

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
