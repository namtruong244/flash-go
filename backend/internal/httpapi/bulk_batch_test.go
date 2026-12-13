package httpapi

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"net/url"
	"os"
	"reflect"
	"testing"

	"github.com/namtruong244/flash-go/backend/internal/auth"
	"github.com/namtruong244/flash-go/backend/internal/store"
)

func postBulk(t *testing.T, db *importDB, body M, key string, want int) M {
	t.Helper()
	v, e := auth.New(auth.Config{DevAuth: true})
	if e != nil {
		t.Fatal(e)
	}
	b, _ := json.Marshal(body)
	req := httptest.NewRequest("POST", "/v1/notes/bulk", bytes.NewReader(b))
	req.RemoteAddr = "127.0.0.1:3000"
	req.Header.Set("Authorization", "Bearer dev")
	req.Header.Set("Idempotency-Key", key)
	out := httptest.NewRecorder()
	New(db, v, true, "", nil).Router().ServeHTTP(out, req)
	var m M
	if e = json.Unmarshal(out.Body.Bytes(), &m); e != nil || out.Code != want {
		t.Fatalf("wanted %d, got %d: %s", want, out.Code, out.Body.String())
	}
	return m
}
func exerciseBulk200(t *testing.T, repo store.Repository) {
	t.Helper()
	db := newImportDB(t, repo)
	db.post(t, importBody(200), "seed", 201)
	ids := []string{}
	for _, n := range db.snapshot(t).all("note") {
		ids = append(ids, str(n, "noteId"))
	}
	if len(ids) != 200 {
		t.Fatal(len(ids))
	}
	db.onWrite = func(_ int, rs []store.Record) {
		if len(rs) > store.MaxChanges {
			t.Fatalf("oversize transaction: %d", len(rs))
		}
	}
	malformed := append(append([]string{}, ids[:199]...), "missing-last")
	previous := db.commits
	postBulk(t, db, M{"noteIds": malformed, "suspend": true}, "bad-last", 404)
	if db.commits != previous {
		t.Fatal("wrote before preflight")
	}
	db.loseAck = db.commits + 1
	m := postBulk(t, db, M{"noteIds": ids, "suspend": true, "addTags": []string{"travel"}}, "200-suspend", 503)
	if str(m, "code") != "bulk_interrupted" {
		t.Fatal(m)
	}
	state := db.snapshot(t)
	count := 0
	for _, n := range state.all("note") {
		if flag(n, "suspended") {
			count++
		}
	}
	if count == 0 || count >= 200 {
		t.Fatalf("expected committed chunk before failure: %d", count)
	}
	for _, c := range state.all("card") {
		if flag(c, "suspended") != flag(state.get("note", str(c, "noteId")), "suspended") {
			t.Fatal("split note from card")
		}
	}
	body := M{"noteIds": ids, "suspend": true, "addTags": []string{"travel"}}
	result := postBulk(t, db, body, "200-suspend", 200)
	if num(result, "affectedNotes") != 200 || num(result, "affectedCards") != 200 {
		t.Fatal(result)
	}
	previous = db.commits
	if v := postBulk(t, db, body, "200-suspend", 200); !reflect.DeepEqual(result, v) {
		t.Fatal("replay returned a different receipt")
	}
	postBulk(t, db, M{"noteIds": ids, "suspend": false}, "200-suspend", 409)
	if db.commits != previous {
		t.Fatal("wrote during replay or collision")
	}
}

func TestBulk200NotesAtomicallyPerNoteAndResume(t *testing.T) { exerciseBulk200(t, store.NewMemory()) }
func TestBulk200NotesDynamoLocal(t *testing.T) {
	endpoint := os.Getenv("DYNAMODB_TEST_ENDPOINT")
	if endpoint == "" {
		t.Skip("DYNAMODB_TEST_ENDPOINT not configured")
	}
	u, e := url.Parse(endpoint)
	if e != nil || u.Scheme != "http" || !enum(u.Hostname(), "localhost", "127.0.0.1", "::1") {
		t.Fatal("expected loopback DynamoDB Local")
	}
	repo, e := store.NewDynamo(t.Context(), "flash-go", endpoint)
	if e != nil {
		t.Fatal(e)
	}
	exerciseBulk200(t, repo)
}
