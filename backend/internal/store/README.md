# Storage contract

The HTTP layer passes the **verified subject** to `Load` and `Apply`; do not substitute a user, partition or object key from a request. Each mutation submits only changed records at the revision read by that request. On `ErrConflict`, reload and repeat the domain checks. Do not retry a previously computed change set at a newer revision.

## Local and production modes

- With explicit development auth, no table and no data directory, state is in memory and is lost on restart.
- For durable local testing on macOS, Linux or FreeBSD, set `FLASH_GO_LOCAL_DATA` to a **directory outside the checkout**, for example `$HOME/.local/share/flash-go`. Use a dedicated local path, not a synchronized or network-mounted folder. The adapter creates a private directory, uses a per-user advisory lock and atomically replaces the 0600 JSON file after syncing its contents. It refuses a shared directory and is not a production backend. The files contain study data in plaintext.
- With `DYNAMODB_TABLE=flash-go`, the AWS SDK uses its standard credential chain in Singapore. Local emulators use a separate static dummy credential pair when `DYNAMODB_ENDPOINT` is explicitly passed to the constructor. The Lambda entry point must not use a development endpoint.

## DynamoDB limits

A `USER#subject` partition contains separate typed records plus a conditional revision row. The stored JSON remains opaque to DynamoDB except for derived key, index and numeric TTL attributes. The service must write affected cards when a parent changes status; `queueDisabled` keeps archived parents out of GSI2 without clearing a card’s own suspension. A review, its write-once event guard, scheduler changes, session position and two daily counts belong in the same transaction.

One transaction accepts **at most 99 changed records** plus the revision, subject to DynamoDB item and transaction size limits. This is a limit on **records**, not input rows; a note can create several cards. Oversized single-transaction operations such as template migrations fail rather than committing partial changes.

Deck status is authoritative immediately for study eligibility. A large archive, trash or restore commits the deck and a durable `deckQueue` marker together. The HTTP handler then performs up to eight fenced transactions in a two-second window; `queueProjectionPending: true` indicates deferred physical work, not a failed deck transition. Maintenance processes pending markers in bounded batches. On conflict it rechecks the current deck status rather than trusting an earlier transition. GSI2 alone is not authoritative while projection is pending or the index is catching up. Suspensions, historical ratings, and FSRS state are preserved.

CSV import is a multi-transaction operation. It validates all mapped rows before starting and commits **whole notes with their cards** alongside a per-user progress receipt. Other devices can see committed batches before the file is complete. On timeout, interruption or a concurrent edit, retry with the same body and `Idempotency-Key` within seven days of the last committed batch. The receipt includes a body fingerprint, a valid-row cursor and counts; repeating a completed request returns the original result without writing more notes. A key reused for another request returns 409. Use a fresh key per intentional import, particularly if duplicates are allowed. Omitting the key coalesces identical bodies. An expired receipt cannot protect against duplicates; check the library before starting again.

FSRS preset changes validate all affected schedules before publishing anything. If the changed cards do not fit a single write, one transaction publishes the preset, deck assignment, receipt and compact pages of recalculated intervals. Every API read overlays these intervals immediately, including review, undo, and backup. Physical card rows and GSI2 are updated in bounded transactions; **an index-only reader must also account for pending pages**. Newer ratings take precedence. A timeout can leave a logically active schedule awaiting physical updates. Retry the same request and `Idempotency-Key` to finish; the next preset change also finishes pending work first. Pending pages have no TTL. Explicit keys replay the completed result for seven days. Requests exceeding the 3 MiB publication or 64 MiB prepared-card budgets fail before publication.

A cold load paginates one whole user partition with strong reads, fenced by revision reads. It never scans the table. One in-process snapshot is eligible for reuse for up to 30 seconds, capped at 32,768 records and an estimated 16 MiB of keys, bodies and record overhead, never beyond the earliest record TTL. Each hit checks the current revision with a consistent read. No request may rely on asynchronous TTL deletion to enforce session expiry. All writers must use the revision protocol.

Cold reads scale with the user's full history and may exceed the latency or throughput budget on large accounts. The adapter writes GSI1 and GSI2 projections; serving hot paths directly from bounded index queries rather than a full snapshot is still work for production scale. DynamoDB Local does not validate AWS provisioned-capacity or billing behavior.

## Local verification

From a checkout with DynamoDB Local running on loopback (port 8000):

```sh
infra/scripts/init-dynamodb.sh
cd backend
DYNAMODB_TEST_ENDPOINT=http://127.0.0.1:8000 go test -race -count=1 ./internal/store/...
DYNAMODB_TEST_ENDPOINT=http://127.0.0.1:8000 go test -race -count=1 ./internal/httpapi -run '^Test(ImportBatch|Preset|DeckProjection)'
```

Without this explicit test endpoint, no process contacts DynamoDB. The opt-in tests use random subjects on the local table; they exercise conditional writes, pagination, queue membership, isolation, a 500-note HTTP import with a cold read and retry, and a 210-card reschedule interrupted during materialization, and GSI2 membership across archive, trash and restore for 205 cards. The R2 tests use an in-memory HTTP transport, not real provider credentials.

## R2 boundaries

Use two different buckets: public immutable media (`R2_BUCKET`) and private staging and exports (`R2_PRIVATE_BUCKET`, default `<R2_BUCKET>-private`). Only the first has a public domain. Set lifecycle expiry on `pending/` and `exports/` in the private bucket and allow PUT from the web origin. Signed uploads bind the MIME type and exact byte count. Send the original Blob/File, not multipart form data. The server rechecks size, declared type and media signature before promoting it with create-only semantics. A replay cannot replace published media. Download links expire in five minutes and use the private bucket. Multipart uploads stream in 8 MiB parts; failed exports attempt to abort the upload.
