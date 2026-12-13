package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"net/url"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/namtruong244/flash-go/backend/internal/auth"
	"github.com/namtruong244/flash-go/backend/internal/store"
)

// A distinct partition per test even when using the shared local table.
type importDB struct {
	store.Repository
	subject string
	commits int
	loseAck int
	onWrite func(int, []store.Record)
}

func (db *importDB) Load(ctx context.Context, _ string) ([]store.Record, int64, error) {
	return db.Repository.Load(ctx, db.subject)
}

func (db *importDB) Apply(ctx context.Context, _ string, rev int64, puts, dels []store.Record) error {
	if db.onWrite != nil {
		db.onWrite(db.commits+1, puts)
	}
	if err := db.Repository.Apply(ctx, db.subject, rev, puts, dels); err != nil {
		return err
	}
	db.commits++
	if db.commits == db.loseAck {
		return errors.New("connection closed after server accepted write")
	}
	return nil
}

func newImportDB(t *testing.T, repo store.Repository) *importDB {
	t.Helper()
	db := &importDB{Repository: repo, subject: "test-import-" + id()}
	deck := store.Record{Kind: "deck", ID: "words", Data: json.RawMessage(`{"deckId":"words","name":"Words","status":"active"}`)}
	if err := repo.Apply(t.Context(), db.subject, 0, []store.Record{deck}, nil); err != nil {
		t.Fatal(err)
	}
	return db
}

func (db *importDB) snapshot(t *testing.T) *state {
	t.Helper()
	rs, _, err := db.Load(t.Context(), "dev")
	if err != nil {
		t.Fatal(err)
	}
	st, err := load(rs)
	if err != nil {
		t.Fatal(err)
	}
	return st
}

func (db *importDB) post(t *testing.T, in M, key string, status int) M {
	t.Helper()
	// Fresh server per request: retries must not rely on process state.
	v, err := auth.New(auth.Config{DevAuth: true})
	if err != nil {
		t.Fatal(err)
	}
	s := New(db, v, true, "", nil)
	b, err := json.Marshal(in)
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("POST", "/v1/imports/commit", bytes.NewReader(b))
	r.RemoteAddr = "127.0.0.1:3000"
	r.Header.Set("Authorization", "Bearer dev")
	r.Header.Set("Content-Type", "application/json")
	if key != "" {
		r.Header.Set("Idempotency-Key", key)
	}
	w := httptest.NewRecorder()
	s.Router().ServeHTTP(w, r)
	var out M
	if w.Code != status || json.Unmarshal(w.Body.Bytes(), &out) != nil {
		t.Fatalf("commit import: want %d; got %d: %s", status, w.Code, w.Body)
	}
	return out
}

func importBody(n int) M {
	var text strings.Builder
	text.WriteString("Term,Definition,Image\n")
	for i := range n {
		fmt.Fprintf(&text, "word%d,nghĩa %d,\n", i, i)
	}
	return M{"deckId": "words", "noteTypeId": "basic", "content": text.String(), "delimiter": "auto",
		"columnMapping": M{"Term": "front", "Definition": "back", "Image": "image"}}
}

func checkImport(t *testing.T, db *importDB, n, cards int) {
	t.Helper()
	st := db.snapshot(t)
	if len(st.by["note"]) != n || len(st.by["card"]) != cards || len(st.by[importKind]) != 1 {
		t.Fatalf("inconsistent import: %d notes, %d cards, %d receipts", len(st.by["note"]), len(st.by["card"]), len(st.by[importKind]))
	}
	for _, c := range st.by["card"] {
		if st.get("note", str(c, "noteId")) == nil {
			t.Fatal("card without matching note")
		}
	}
}

func TestImportBatchResume(t *testing.T) {
	db := newImportDB(t, store.NewMemory())
	db.loseAck = 2
	in := importBody(500)
	in["noteTypeId"], in["skipDuplicates"] = "basic_reversed", false
	// Every commit includes complete rows, not a note in one transaction
	// followed by its cards (or cursor) in a subsequent transaction.
	db.onWrite = func(batch int, puts []store.Record) {
		st, err := load(puts)
		if err != nil || len(puts) > store.MaxChanges || len(st.by[importKind]) != 1 {
			t.Fatalf("bad transaction %d, %d records: %v", batch, len(puts), err)
		}
		cards := map[string]int{}
		for _, card := range st.by["card"] {
			cards[str(card, "noteId")]++
		}
		if len(cards) == 0 || len(cards) != len(st.by["note"]) {
			t.Fatal("missing notes or cards in batch")
		}
		for k := range st.by["note"] {
			if cards[k] != 2 {
				t.Fatal("split a reversed note across transactions")
			}
		}
	}
	if out := db.post(t, in, "batch-a", 503); str(out, "code") != "import_interrupted" {
		t.Fatal(out)
	}
	progress := db.snapshot(t).all(importKind)[0]
	n := int(num(progress, "next"))
	if flag(progress, "complete") || n <= 0 || n >= 500 || n != int(num(progress, "addedNotes")) {
		t.Fatal("expected resumable progress", progress)
	}
	checkImport(t, db, n, 2*n)
	result := db.post(t, in, "batch-a", 201)
	if num(result, "addedNotes") != 500 || num(result, "addedCards") != 1000 || len(arr(result["skippedDuplicates"])) != 0 {
		t.Fatal(result)
	}
	checkImport(t, db, 500, 1000)
	writes := db.commits
	if replay := db.post(t, in, "batch-a", 201); !reflect.DeepEqual(replay, result) || db.commits != writes {
		t.Fatal("retry wrote new rows or changed counts", replay)
	}
	in["skipDuplicates"] = true
	db.post(t, in, "batch-a", 409)
	if db.commits != writes {
		t.Fatal("conflicting key changed prior results")
	}
}

func TestImportBatchPreflight(t *testing.T) {
	db := newImportDB(t, store.NewMemory())
	in := importBody(120)
	db.post(t, in, "bad/key", 400)
	db.post(t, in, strings.Repeat("k", 129), 400)
	data := str(in, "content")
	in["content"] = data + ",missing front,\n"
	db.post(t, in, "bad-csv", 400)
	in["content"] = data + "last,last,missing-media-id\n"
	// This row passes CSV parsing but fails normal note validation.
	out := db.post(t, in, "missing-media", 400)
	if !strings.Contains(str(out, "message"), "Row 122") {
		t.Fatal(out)
	}
	if db.commits != 0 {
		t.Fatal("late invalid row left partial data")
	}
}

func TestImportBatchSkippedAndConflict(t *testing.T) {
	db := newImportDB(t, store.NewMemory())
	in := importBody(120)
	in["content"] = str(in, "content") + ",invalid,\nWORD2,copy,\n"
	in["skipInvalidRows"] = true
	// A concurrent device adds a duplicate in the remaining rows. The
	// second revision check must force a fresh preview for that suffix.
	db.onWrite = func(batch int, _ []store.Record) {
		if batch == 2 {
			db.onWrite = nil
			note := store.Record{Kind: "note", ID: "concurrent", Data: json.RawMessage(`{"deckId":"words","fields":{"back":"existing","front":"word119"},"noteId":"concurrent","noteTypeId":"basic","status":"active"}`)}
			if err := db.Repository.Apply(t.Context(), db.subject, 2, []store.Record{note}, nil); err != nil {
				t.Fatal(err)
			}
		}
	}
	result := db.post(t, in, "", 201)
	if num(result, "addedNotes") != 119 || num(result, "skippedInvalidRows") != 1 || !reflect.DeepEqual(stringsOf(result["skippedDuplicates"]), []string{"word119", "WORD2"}) {
		t.Fatal(result)
	}
	_, rev, err := db.Load(t.Context(), "dev")
	if err != nil {
		t.Fatal(err)
	}
	// Body-hash retries also replay the original response after deck removal.
	if err := db.Repository.Apply(t.Context(), db.subject, rev, nil, []store.Record{{Kind: "deck", ID: "words"}, {Kind: "noteType", ID: "basic"}}); err != nil {
		t.Fatal(err)
	}
	writes := db.commits
	if replay := db.post(t, in, "", 201); !reflect.DeepEqual(replay, result) || db.commits != writes {
		t.Fatal("did not preserve original skipped labels", replay)
	}
}

func exerciseMappedImport(t *testing.T, repo store.Repository) {
	t.Helper()
	db := newImportDB(t, repo)
	v, err := auth.New(auth.Config{DevAuth: true})
	if err != nil {
		t.Fatal(err)
	}
	h := reviewHarness{t: t, repo: db, handler: New(db, v, true, "", nil).Router()}
	in := importBody(498)
	in["content"] = strings.ReplaceAll(str(in, "content")+"WORD1,duplicate,\nno-answer,,\n", ",", "\t")
	in["filename"] = "notes.tsv"
	start := time.Now()
	preview := h.call("POST", "/imports/preview", in, 200)
	invalid := rows(preview["invalidRows"])
	if num(preview, "newNoteCount") != 498 || num(preview, "duplicateCount") != 1 ||
		len(invalid) != 1 || num(invalid[0], "rowNumber") != 501 || str(invalid[0], "missingField") != "Back" {
		t.Fatal("incorrect import preview", preview)
	}
	in["skipInvalidRows"] = true
	result := db.post(t, in, "mapped-tsv", 201)
	t.Logf("500 mapped TSV rows through preview and commit: %s", time.Since(start))
	if num(result, "addedNotes") != 498 || num(result, "addedCards") != 498 || num(result, "skippedInvalidRows") != 1 ||
		!reflect.DeepEqual(stringsOf(result["skippedDuplicates"]), []string{"WORD1"}) {
		t.Fatal(result)
	}
	checkImport(t, db, 498, 498)
}

func TestImportBatchMapped(t *testing.T) {
	exerciseMappedImport(t, store.NewMemory())
}

func TestImportBatchDynamoLocal(t *testing.T) {
	endpoint := os.Getenv("DYNAMODB_TEST_ENDPOINT")
	if endpoint == "" {
		t.Skip("DYNAMODB_TEST_ENDPOINT not configured")
	}
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "http" || !enum(u.Hostname(), "localhost", "127.0.0.1", "::1") {
		t.Fatal("expected loopback DynamoDB Local endpoint")
	}
	dynamo := func() store.Repository {
		repo, err := store.NewDynamo(t.Context(), "flash-go", endpoint)
		if err != nil {
			t.Fatal(err)
		}
		return repo
	}
	db := newImportDB(t, dynamo())
	in := importBody(500)
	start := time.Now()
	result := db.post(t, in, "five-hundred", 201)
	t.Logf("DynamoDB Local HTTP commit of 500 notes: %s, %d transactions", time.Since(start), db.commits)
	if num(result, "addedNotes") != 500 || num(result, "addedCards") != 500 || db.commits < 11 {
		t.Fatal(result, db.commits)
	}
	// Force a fresh SDK client and a cold read from the actual database.
	db.Repository = dynamo()
	checkImport(t, db, 500, 500)
	writes := db.commits
	if replay := db.post(t, in, "five-hundred", 201); !reflect.DeepEqual(replay, result) || db.commits != writes {
		t.Fatal("DynamoDB retry failed", replay)
	}
	exerciseMappedImport(t, dynamo())
}
