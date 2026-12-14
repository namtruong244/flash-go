package httpapi

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"sync"
	"testing"
	"time"

	"github.com/namtruong244/flash-go/backend/internal/auth"
	"github.com/namtruong244/flash-go/backend/internal/store"
)

// These tests enter through the same /v1 HTTP handlers as the browser,
// persisting and reloading the whole partition after each call.
type reviewHarness struct {
	t       *testing.T
	now     time.Time
	handler http.Handler
	repo    store.Repository
	did     string
}

func newReviewHarness(t *testing.T) *reviewHarness {
	t.Helper()
	v, err := auth.New(auth.Config{DevAuth: true})
	if err != nil {
		t.Fatal(err)
	}
	h := &reviewHarness{t: t, repo: store.NewMemory(), now: time.Date(2026, 12, 13, 16, 58, 0, 0, time.UTC)}
	srv := New(h.repo, v, true, "", nil)
	srv.now = func() time.Time { return h.now }
	h.handler = srv.Router()
	h.call("POST", "/onboarding/study-plan", M{"displayName": "Minh", "dailyGoalMinutes": 10, "reminderTime": "08:00", "timezone": "Asia/Ho_Chi_Minh"}, 200)
	deck := h.call("POST", "/onboarding/first-deck", M{"action": "empty_deck", "deckName": "Words"}, 201)
	h.did = str(deck, "deckId")
	if h.did == "" {
		t.Fatal("missing deck ID")
	}
	return h
}

func (h *reviewHarness) execute(method, path string, body M) *httptest.ResponseRecorder {
	var raw []byte
	if body != nil {
		raw, _ = json.Marshal(body)
	}
	r := httptest.NewRequest(method, "/v1"+path, bytes.NewReader(raw))
	r.RemoteAddr = "127.0.0.1:3000"
	r.Header.Set("Authorization", "Bearer dev")
	r.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	h.handler.ServeHTTP(rr, r)
	return rr
}

func (h *reviewHarness) call(method, path string, body M, status int) M {
	h.t.Helper()
	rr := h.execute(method, path, body)
	var out M
	if rr.Code != status || json.Unmarshal(rr.Body.Bytes(), &out) != nil {
		h.t.Fatalf("%s %s: want %d, got %d: %s", method, path, status, rr.Code, rr.Body)
	}
	return out
}

func (h *reviewHarness) snapshot() *state {
	h.t.Helper()
	rs, _, e := h.repo.Load(h.t.Context(), "dev")
	if e != nil {
		h.t.Fatal(e)
	}
	state, e := load(rs)
	if e != nil {
		h.t.Fatal(e)
	}
	return state
}

func (h *reviewHarness) add(word string) M {
	h.t.Helper()
	return h.call("POST", "/notes", M{"deckId": h.did, "noteTypeId": "basic", "fields": M{"front": word, "back": "answer"}}, 201)
}

func (h *reviewHarness) start() M {
	h.t.Helper()
	return h.call("POST", "/study/sessions", M{"mode": "deck_review", "deckId": h.did}, 201)
}

const (
	firstID  = "21381978-1111-4000-9141-03703b11c360"
	secondID = "21381978-2222-7000-9141-03703b11c360"
	thirdID  = "21381978-3333-4000-9141-03703b11c360"
)

func ratingBody(card, event, rating string) M {
	return M{"cardId": card, "reviewEventId": event, "rating": rating, "durationMs": 1100}
}

func TestReviewLifecycle(t *testing.T) {
	h := newReviewHarness(t)
	h.add("fly")
	h.add("sky")
	today := h.call("GET", "/study/today", nil, 200)
	if str(today, "state") != "ready" || num(obj(today["primaryDeck"]), "newTodayCount") != 2 {
		t.Fatal(today)
	}
	session := h.start()
	path := "/study/sessions/" + str(session, "sessionId")
	cards := rows(session["cards"])
	if len(cards) != 2 || len(obj(cards[0]["intervalPreviews"])) != 4 || len(rows(cards[0]["fieldDefinitions"])) == 0 || str(obj(cards[0]["template"]), "name") == "" {
		t.Fatal("incomplete preloaded cards")
	}
	first, second := str(cards[0], "cardId"), str(cards[1], "cardId")
	initial := h.snapshot().get("card", first)["fsrs"]
	h.call("POST", path+"/reviews", ratingBody(second, firstID, "again"), 409)
	h.call("POST", path+"/reviews", ratingBody(first, "not-a-uuid", "again"), 400)
	h.call("POST", path+"/reviews", ratingBody(first, firstID, "unknown"), 400)
	grade := ratingBody(first, firstID, "again")
	reviewed := h.call("POST", path+"/reviews", grade, 200)
	if num(reviewed, "currentIndex") != 0 || flag(reviewed, "deduplicated") || str(obj(reviewed["requeueCard"]), "cardId") != first {
		t.Fatal(reviewed)
	}
	retry := h.call("POST", path+"/reviews", grade, 200)
	if !flag(retry, "deduplicated") || num(retry, "reviewedCount") != 1 || !reflect.DeepEqual(reviewed["requeueCard"], retry["requeueCard"]) {
		t.Fatal(retry)
	}
	h.call("POST", path+"/reviews", ratingBody(first, firstID, "easy"), 409)
	h.call("PUT", "/cards/"+first+"/bookmark", M{"bookmarked": true}, 200)
	h.call("POST", path+"/pause", M{"studyTimeMs": 1300}, 200)
	h.call("POST", path+"/reviews", ratingBody(second, secondID, "easy"), 409)
	today = h.call("GET", "/study/today", nil, 200)
	if str(today, "state") != "resume" || num(obj(today["resumableSession"]), "currentIndex") != 0 || num(obj(today["resumableSession"]), "reviewedCount") != 1 {
		t.Fatal(today)
	}
	resumed := h.call("GET", path, nil, 200)
	if !flag(resumed, "canUndo") || num(resumed, "studyTimeMs") != 1300 || str(rows(resumed["cards"])[0], "cardId") != second || !flag(rows(resumed["cards"])[1], "bookmarked") {
		t.Fatal("resume lost state")
	}
	// Undo on the next civil day must repair yesterday's aggregates.
	h.now = h.now.Add(3 * time.Minute)
	undone := h.call("POST", path+"/undo", M{}, 200)
	if flag(undone, "canUndo") || num(undone, "currentIndex") != 0 || num(undone, "studyTimeMs") != 200 {
		t.Fatal("wrong cursor or time after undo")
	}
	h.call("POST", path+"/undo", M{}, 409)
	h.call("POST", path+"/reviews", grade, 200)
	snapshot := h.snapshot()
	if !reflect.DeepEqual(initial, snapshot.get("card", first)["fsrs"]) || !flag(snapshot.get("review", firstID), "undone") {
		t.Fatal("undo or retry modified history")
	}
	if num(snapshot.get("daily", "2026-12-13#ALL"), "reviews") != 0 {
		t.Fatal("wrong daily rollup after undo")
	}
	h.call("POST", path+"/reviews", ratingBody(first, secondID, "again"), 200)
	result := h.call("POST", path+"/reviews", ratingBody(second, thirdID, "easy"), 200)
	if flag(result, "completed") || result["sessionSummary"] != nil {
		t.Fatal("completed before the failed card returned")
	}
	result = h.call("POST", path+"/reviews", ratingBody(first, "21381978-4444-4000-9141-03703b11c360", "good"), 200)
	if flag(result, "completed") || num(obj(h.snapshot().get("card", first)["fsrs"]), "step") != 1 {
		t.Fatal("Good did not advance the learner")
	}
	result = h.call("POST", path+"/reviews", ratingBody(first, "21381978-5555-4000-9141-03703b11c360", "good"), 200)
	summary := obj(result["sessionSummary"])
	if !flag(result, "completed") || num(summary, "recallRatio") != 3.0/4 || num(summary, "totalCards") != 2 || num(summary, "reviewedCount") != 4 || num(summary, "studyTimeMs") != 4600 || len(stringsOf(summary["againCardIds"])) != 1 {
		t.Fatal(result)
	}
	today = h.call("GET", "/study/today", nil, 200)
	if str(today, "state") != "caught_up" || num(obj(today["todayStats"]), "reviewed") != 4 {
		t.Fatal(today)
	}
	hard := h.call("POST", "/study/sessions", M{"mode": "difficult_practice"}, 201)
	if num(hard, "totalCards") != 1 || str(rows(hard["cards"])[0], "cardId") != first {
		t.Fatal("wrong Again queue")
	}
	h.now = h.now.Add(time.Minute)
	// The successful retry graduated this card. Its old one-minute due
	// date must not cause a second copy to reappear in a new deck session.
	h.call("POST", "/study/sessions", M{"mode": "deck_review", "deckId": h.did}, 409)
}

func TestResumeRefreshesAndSkipsDeletedNotes(t *testing.T) {
	h := newReviewHarness(t)
	for _, word := range []string{"fly", "sky", "sea", "wind", "bird"} {
		h.add(word)
	}
	if n := num(obj(h.call("GET", "/study/today", nil, 200)["primaryDeck"]), "newTodayCount"); n != 4 {
		t.Fatalf("daily limit ignored: %v", n)
	}
	session := h.start()
	path := "/study/sessions/" + str(session, "sessionId")
	queue := rows(session["cards"])
	if len(queue) != 4 {
		t.Fatal("preset not applied")
	}
	h.call("POST", path+"/pause", nil, 200)
	h.call("DELETE", "/notes/"+str(queue[0], "noteId"), nil, 200)
	h.call("PUT", "/notes/"+str(queue[1], "noteId"), M{"deckId": h.did, "noteTypeId": "basic", "fields": M{"front": "edited", "back": "answer"}}, 200)
	resumed := h.call("GET", path, nil, 200)
	if num(resumed, "totalCards") != 3 || str(rows(resumed["cards"])[0], "primaryText") != "edited" {
		t.Fatal("stale deck content")
	}
	h.call("POST", "/decks/"+h.did+"/archive", nil, 200)
	h.call("POST", path+"/reviews", ratingBody(str(queue[1], "cardId"), firstID, "easy"), 409)
	today := h.call("GET", "/study/today", nil, 200)
	if str(today, "state") != "caught_up" || today["primaryDeck"] != nil {
		t.Fatal("archive leaked into active study")
	}
}

func TestConcurrentReviewRetriesAndStaleUndo(t *testing.T) {
	h := newReviewHarness(t)
	h.add("fly")
	h.add("sky")
	first := h.start()
	other := h.start()
	cid := str(rows(first["cards"])[0], "cardId")
	path := "/study/sessions/" + str(first, "sessionId")
	grade := ratingBody(cid, firstID, "easy")
	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			res := h.execute("POST", path+"/reviews", grade)
			if res.Code != 200 {
				t.Errorf("concurrent replay: %s", res.Body)
			}
		}()
	}
	wg.Wait()
	st := h.snapshot()
	if len(st.all("review")) != 1 || len(st.all("revevent")) != 1 || num(st.get("daily", "2026-12-13#ALL"), "reviews") != 1 {
		t.Fatal("rating not idempotent")
	}
	h.now = h.now.Add(time.Minute)
	h.call("POST", "/study/sessions/"+str(other, "sessionId")+"/reviews", ratingBody(cid, secondID, "hard"), 200)
	h.call("POST", path+"/undo", nil, 409)
	if num(obj(h.snapshot().get("card", cid)["fsrs"]), "reps") != 2 {
		t.Fatal("newer rating was lost")
	}
}

func TestSpecializedPreloads(t *testing.T) {
	h := newReviewHarness(t)
	h.call("POST", "/notes", M{"deckId": h.did, "noteTypeId": "cloze", "fields": M{"front": "The bird flies"},
		"clozeConfig": M{"gaps": []M{{"gapIndex": 3, "answer": "bird", "hint": "noun"}, {"gapIndex": 1, "answer": "flies", "hint": "verb"}}}}, 201)
	h.call("POST", "/notes", M{"deckId": h.did, "noteTypeId": "kanji_builder", "fields": M{"front": "自転車", "back": "bicycle"},
		"kanjiConfig": M{"targetWord": "自転車", "distractors": []M{{"kanji": "白", "similarityType": "shape", "targetIndex": 0}}}}, 201)
	session := h.start()
	cards := rows(session["cards"])
	if len(cards) != 3 {
		t.Fatal("wrong number of specialized cards")
	}
	for _, card := range cards {
		switch str(card, "cardKey") {
		case "cloze:3":
			if str(obj(card["clozePayload"]), "answer") != "bird" || num(card, "siblingCount") != 2 {
				t.Fatal(card)
			}
		case "cloze:1":
			if str(obj(card["clozePayload"]), "answer") != "flies" {
				t.Fatal(card)
			}
		case "tpl:forward":
			if str(obj(card["kanjiPayload"]), "targetWord") != "自転車" {
				t.Fatal(card)
			}
		default:
			t.Fatal(card)
		}
	}
}

func TestMediaPreloadAndPhotoPrompt(t *testing.T) {
	h := newReviewHarness(t)
	mid := id()
	url := "https://media.example.org/sample.jpg"
	data, err := json.Marshal(M{"mediaId": mid, "kind": "image", "complete": true, "mimeType": "image/jpeg", "publicUrl": url, "objectKey": "internal-key", "sizeBytes": 43})
	if err != nil {
		t.Fatal(err)
	}
	_, rev, err := h.repo.Load(t.Context(), "dev")
	if err != nil {
		t.Fatal(err)
	}
	if err = h.repo.Apply(t.Context(), "dev", rev, []store.Record{{Kind: "media", ID: mid, Data: data}}, nil); err != nil {
		t.Fatal(err)
	}
	h.call("POST", "/notes", M{"deckId": h.did, "noteTypeId": "photo_recall", "fields": M{"image": mid, "back": "anatomy"}}, 201)
	pin := M{"labelIndex": 7, "text": "Wing", "anchorX": 0, "anchorY": 0.1, "badgeX": 0.12, "badgeY": 1}
	h.call("POST", "/notes", M{"deckId": h.did, "noteTypeId": "image_occlusion", "fields": M{"image": mid},
		"occlusionConfig": M{"hideOtherLabels": true, "imageMediaId": mid, "labels": []M{pin}}}, 201)
	cards := rows(h.start()["cards"])
	if len(cards) != 2 {
		t.Fatal("missing media cards")
	}
	for _, card := range cards {
		if str(obj(card["mediaById"]), mid) != url || len(rows(card["media"])) != 1 || rows(card["media"])[0]["objectKey"] != nil {
			t.Fatal("unexpected media metadata", card)
		}
		switch str(card, "noteTypeKind") {
		case "photo_recall":
			if str(card, "primaryText") != "" || str(card, "secondaryText") != "anatomy" {
				t.Fatal("answer revealed on question side")
			}
		case "image_occlusion":
			p := obj(card["occlusionPayload"])
			if str(p, "imageUrl") != url || num(p, "labelIndex") != 7 || !flag(p, "hideOtherLabels") {
				t.Fatal(p)
			}
		default:
			t.Fatal(card)
		}
	}
}

func TestReviewOptionsAndPauseReplacement(t *testing.T) {
	h := newReviewHarness(t)
	for _, word := range []string{"one", "two", "three", "four", "five"} {
		h.add(word)
	}
	for _, badLimit := range []any{nil, "3", -1, 501, 2.5} {
		h.call("POST", "/study/sessions", M{"mode": "deck_review", "deckId": h.did, "newLimit": badLimit}, 400)
	}
	first := h.start()
	path := "/study/sessions/" + str(first, "sessionId")
	h.call("POST", path+"/pause", M{"studyTimeMs": 0}, 200)
	next := h.call("POST", "/study/sessions", M{"mode": "deck_review", "deckId": h.did, "newLimit": 5, "order": "mixed", "autoPlayAudio": true}, 201)
	if num(next, "totalCards") != 5 || !flag(next, "autoPlayAudio") {
		t.Fatal("explicit overrides were not applied")
	}
	h.call("GET", path, nil, 409)
}
