package httpapi

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"net/url"
	"os"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/namtruong244/flash-go/backend/internal/auth"
	"github.com/namtruong244/flash-go/backend/internal/store"
	"github.com/namtruong244/flash-go/backend/internal/study"
)

func scheduledDB(t *testing.T, repo store.Repository, count int) *importDB {
	t.Helper()
	db := newImportDB(t, repo)
	db.post(t, importBody(count), "fixture", 201)
	raw, rev, err := db.Load(t.Context(), "dev")
	if err != nil {
		t.Fatal(err)
	}
	st, err := load(raw)
	if err != nil {
		t.Fatal(err)
	}
	st.get("deck", "words")["fsrsPresetId"] = "everyday"
	last := time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC)
	for _, card := range st.by["card"] {
		card["fsrs"] = asMap(study.State{State: "review", Due: last.AddDate(0, 0, 30), LastReview: &last, ScheduledDays: 30, Difficulty: 5, Stability: 30, Reps: 6, Lapses: 2})
	}
	st.set("review", "historical", M{"reviewedAt": stamp(last), "reviewEventId": "historical", "intervalDays": 30})
	fixtures, _, err := st.diff()
	if err != nil {
		t.Fatal(err)
	}
	for group := range slices.Chunk(fixtures, store.MaxChanges) {
		if err := repo.Apply(t.Context(), db.subject, rev, group, nil); err != nil {
			t.Fatal(err)
		}
		rev++
	}
	db.commits = 0
	return db
}

func presetBody() M {
	return M{"name": "Short", "desiredRetention": .97, "newCardsPerDay": 5, "maxReviewsPerDay": 30, "relearningSteps": []string{"8m"}, "applyToExistingNow": true}
}

func presetRequest(t *testing.T, db *importDB, body M, key string, create bool, status int) M {
	t.Helper()
	method, path := "PUT", "/v1/fsrs-presets/everyday"
	if create {
		method, path = "POST", "/v1/fsrs-presets"
	}
	v, err := auth.New(auth.Config{DevAuth: true})
	if err != nil {
		t.Fatal(err)
	}
	payload, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest(method, path, bytes.NewReader(payload))
	r.RemoteAddr = "127.0.0.1:3000"
	r.Header.Set("Authorization", "Bearer dev")
	r.Header.Set("Content-Type", "application/json")
	if key != "" {
		r.Header.Set("Idempotency-Key", key)
	}
	w := httptest.NewRecorder()
	New(db, v, true, "", nil).Router().ServeHTTP(w, r)
	var result M
	if w.Code != status || json.Unmarshal(w.Body.Bytes(), &result) != nil {
		t.Fatalf("%s %s: expected %d, got %d: %s", method, path, status, w.Code, w.Body)
	}
	return result
}

func TestPresetBatchPublicationReviewUndo(t *testing.T) {
	db := scheduledDB(t, store.NewMemory(), 300)
	body := presetBody()
	prior := db.snapshot(t).get("review", "historical")
	db.loseAck = 1
	if result := presetRequest(t, db, body, "preset-a", false, 503); str(result, "code") != "schedule_interrupted" {
		t.Fatal(result)
	}
	// The first transaction currently contains zero physical card writes.
	// On a cold read every interval must nevertheless reflect the new rule.
	st := db.snapshot(t)
	if len(st.by[schedulePage]) != 2 || num(st.get("preset", "everyday"), "desiredRetention") != .97 {
		t.Fatal("schedule not published atomically")
	}
	for _, c := range st.by["card"] {
		f := obj(c["fsrs"])
		if num(f, "scheduledDays") >= 30 || num(f, "reps") != 6 || num(f, "lapses") != 2 || num(f, "stability") != 30 {
			t.Fatal("mixed intervals or reset memory", f)
		}
	}
	if puts, deletes, err := st.diff(); err != nil || len(puts)+len(deletes) != 0 {
		t.Fatal("read attempted to rewrite pending cards", len(puts), len(deletes), err)
	}
	changed := cp(body)
	changed["desiredRetention"] = .86
	presetRequest(t, db, changed, "preset-a", false, 409)
	if db.commits != 1 {
		t.Fatal("same key overwrote pending schedule")
	}

	// Another device reviews and undoes an overlaid card, then submits
	// a different rating. The pending schedule must not erase that review.
	v, err := auth.New(auth.Config{DevAuth: true})
	if err != nil {
		t.Fatal(err)
	}
	h := reviewHarness{t: t, repo: db, handler: New(db, v, true, "", nil).Router(), did: "words"}
	sess := h.start()
	path := "/study/sessions/" + str(sess, "sessionId")
	cid := str(rows(sess["cards"])[0], "cardId")
	interval := st.get("card", cid)["fsrs"]
	h.call("POST", path+"/reviews", ratingBody(cid, firstID, "good"), 200)
	h.call("POST", path+"/undo", nil, 200)
	if after := h.snapshot().get("card", cid)["fsrs"]; !reflect.DeepEqual(interval, after) {
		t.Fatal("undo restored the pre-schedule interval", after)
	}
	h.call("POST", path+"/reviews", ratingBody(cid, secondID, "easy"), 200)
	rated := h.snapshot().get("card", cid)
	if str(rated, "scheduleRevision") == "" || num(obj(rated["fsrs"]), "reps") != 7 {
		t.Fatal(rated)
	}

	db.loseAck = db.commits + 1
	presetRequest(t, db, body, "preset-a", false, 503)
	if len(db.snapshot(t).by[schedulePage]) == 0 {
		t.Fatal("lost pending manifest after interruption")
	}
	// Force a revision conflict inside materialization: preserve a bookmark
	// added concurrently, without duplicating the old rating or count.
	db.onWrite = func(_ int, writes []store.Record) {
		db.onWrite = nil
		for _, r := range writes {
			if r.Kind == "card" {
				h.call("PUT", "/cards/"+r.ID+"/bookmark", M{"bookmarked": true}, 200)
				break
			}
		}
	}
	out := presetRequest(t, db, body, "preset-a", false, 200)
	if num(out, "rescheduledCount") != 300 {
		t.Fatal(out)
	}
	st = db.snapshot(t)
	if len(st.by[schedulePage]) != 0 || !reflect.DeepEqual(prior, st.get("review", "historical")) || !reflect.DeepEqual(rated, st.get("card", cid)) {
		t.Fatal("resume lost a review, interval or cleanup")
	}
	marked := 0
	for _, card := range st.by["card"] {
		if flag(card, "bookmarked") {
			marked++
		}
		if num(obj(card["fsrs"]), "scheduledDays") == 30 {
			t.Fatal("unmaterialized interval")
		}
	}
	if marked != 1 {
		t.Fatal("lost concurrent bookmark")
	}
	writes := db.commits
	if again := presetRequest(t, db, body, "preset-a", false, 200); !reflect.DeepEqual(out, again) || db.commits != writes {
		t.Fatal("replay changed state", again)
	}
}

func exerciseScheduleCreate(t *testing.T, repo store.Repository) {
	t.Helper()
	db := scheduledDB(t, repo, 210)
	body := presetBody()
	body["applyToDeckId"] = "words"
	db.onWrite = func(n int, puts []store.Record) {
		if len(puts) > store.MaxChanges {
			t.Fatalf("oversized transaction %d", n)
		}
	}
	db.loseAck = 2
	presetRequest(t, db, body, "new-preset", true, 503)
	result := presetRequest(t, db, body, "new-preset", true, 201)
	st := db.snapshot(t)
	if num(result, "rescheduledCount") != 210 || len(st.by["preset"]) != 2 || len(st.by[schedulePage]) != 0 || str(result, "presetId") != str(st.get("deck", "words"), "fsrsPresetId") {
		t.Fatal("duplicate preset or incomplete assignment", result)
	}
	for _, card := range st.by["card"] {
		if num(obj(card["fsrs"]), "scheduledDays") >= 30 {
			t.Fatal("stale schedule after retry")
		}
	}
	writes := db.commits
	if replay := presetRequest(t, db, body, "new-preset", true, 201); !reflect.DeepEqual(result, replay) || db.commits != writes {
		t.Fatal("POST replay created an extra preset")
	}
}

func TestPresetBatchCreate(t *testing.T) {
	exerciseScheduleCreate(t, store.NewMemory())
}

func TestPresetBatchDynamoLocal(t *testing.T) {
	endpoint := os.Getenv("DYNAMODB_TEST_ENDPOINT")
	if endpoint == "" {
		t.Skip("DYNAMODB_TEST_ENDPOINT not configured")
	}
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "http" || !enum(u.Hostname(), "localhost", "127.0.0.1", "::1") {
		t.Fatal("loopback required")
	}
	repo, err := store.NewDynamo(t.Context(), "flash-go", endpoint)
	if err != nil {
		t.Fatal(err)
	}
	exerciseScheduleCreate(t, repo)
}

func TestPresetManifestTenThousand(t *testing.T) {
	if testing.Short() {
		t.Skip("large preset preflight")
	}
	before := json.RawMessage(`{"fsrs":{"due":"2026-01-25T00:00:00Z","scheduledDays":24,"step":0}}`)
	rs := make([]store.Record, 10000)
	for i := range rs {
		rs[i] = store.Record{Kind: "card", ID: id(), Data: before}
	}
	st, err := load(rs)
	if err != nil {
		t.Fatal(err)
	}
	for _, card := range st.by["card"] {
		fs := obj(card["fsrs"])
		fs["due"] = "2026-01-03T00:00:00Z"
		fs["scheduledDays"] = 2
	}
	plan, staged, err := prepareSchedule(st, importHash("key"), importHash("body"), M{"rescheduledCount": len(rs)}, &call{now: time.Now()})
	if err != nil || !staged || len(plan) > store.MaxChanges {
		t.Fatal(err, staged, len(plan))
	}
	total := 0
	for _, r := range plan {
		if len(r.Data) > 380<<10 {
			t.Fatal("oversized page", len(r.Data))
		}
		total += len(r.Data)
	}
	t.Logf("10,000 ULIDs: %d pages plus receipt, %d bytes", len(plan)-1, total)
	snapshot, err := load(append(rs, plan...))
	if err != nil {
		t.Fatal(err)
	}
	for _, card := range snapshot.by["card"] {
		if num(obj(card["fsrs"]), "scheduledDays") != 2 {
			t.Fatal("schedule page missing")
		}
	}
}

func TestPresetUnkeyedAndPreflight(t *testing.T) {
	db := scheduledDB(t, store.NewMemory(), 110)
	in := presetBody()
	out := presetRequest(t, db, in, "", false, 200)
	writes := db.commits
	if replay := presetRequest(t, db, in, "", false, 200); !reflect.DeepEqual(replay, out) || db.commits != writes {
		t.Fatal("unkeyed replay changed state")
	}
	in["desiredRetention"] = .80
	presetRequest(t, db, in, "", false, 200)
	in["desiredRetention"] = .97
	presetRequest(t, db, in, "", false, 200)
	if num(db.snapshot(t).get("preset", "everyday"), "desiredRetention") != .97 {
		t.Fatal("cached a stale prior preset")
	}
	_, rev, err := db.Load(t.Context(), "dev")
	if err != nil {
		t.Fatal(err)
	}
	broken := store.Record{Kind: "card", ID: "zz-last", Data: json.RawMessage(`{"cardId":"zz-last","deckId":"words","fsrs":{"state":"bad"},"status":"active"}`)}
	if err = db.Repository.Apply(t.Context(), db.subject, rev, []store.Record{broken}, nil); err != nil {
		t.Fatal(err)
	}
	writes = db.commits
	in["desiredRetention"] = .74
	presetRequest(t, db, in, "other", false, 400)
	if db.commits != writes || num(db.snapshot(t).get("preset", "everyday"), "desiredRetention") != .97 {
		t.Fatal("invalid final card changed preset")
	}
}
