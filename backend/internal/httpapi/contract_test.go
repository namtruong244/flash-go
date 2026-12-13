package httpapi_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/namtruong244/flash-go/backend/internal/auth"
	"github.com/namtruong244/flash-go/backend/internal/httpapi"
	"github.com/namtruong244/flash-go/backend/internal/store"
)

// The optional JSON transcript lets tools/verify_openapi.py validate the actual
// requests and responses against the source YAML, without a listening server,
// a generated copy of the contract, a network call or real credentials.
type object = map[string]any
type fixture struct {
	t       *testing.T
	router  http.Handler
	session string
}

func contractAPI(t *testing.T) fixture {
	t.Helper()
	// Never inherit release credentials or use an existing tenant in tests.
	for _, key := range []string{"AWS_LAMBDA_RUNTIME_API", "AWS_LAMBDA_FUNCTION_NAME", "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "MEDIA_BASE_URL", "R2_BUCKET", "WORKERS_AI_TOKEN", "PEXELS_API_KEY", "TTS_ENABLED", "COGNITO_EMAIL_OTP"} {
		t.Setenv(key, "")
	}
	t.Setenv("FLASH_GO_DEV_AUTH", "1")
	v, err := auth.New(auth.Config{DevAuth: true})
	if err != nil {
		t.Fatal(err)
	}
	return fixture{t: t, router: httpapi.New(store.NewMemory(), v, true, "", make([]byte, 32)).Router()}
}

func (f fixture) send(method, path string, in object, status int, authenticated bool) object {
	f.t.Helper()
	var payload []byte
	var err error
	if in != nil {
		payload, err = json.Marshal(in)
		if err != nil {
			f.t.Fatal(err)
		}
	}
	req := httptest.NewRequest(method, "/v1"+path, bytes.NewReader(payload))
	req.RemoteAddr = "127.0.0.1:3000"
	if authenticated {
		req.Header.Set("Authorization", "Bearer dev")
	}
	if f.session != "" {
		req.Header.Set("X-Device-Session-Id", f.session)
	}
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	ctx := chi.NewRouteContext()
	if !f.router.(chi.Routes).Match(ctx, method, req.URL.Path) {
		f.t.Fatalf("unrouted: %s %s", method, path)
	}
	rr := httptest.NewRecorder()
	f.router.ServeHTTP(rr, req)
	var out object
	if rr.Code != status || !strings.HasPrefix(rr.Header().Get("Content-Type"), "application/json") || json.Unmarshal(rr.Body.Bytes(), &out) != nil || out == nil {
		f.t.Fatalf("%s %s: expected JSON status %d, got %d %s", method, path, status, rr.Code, rr.Body.String())
	}
	if status >= 400 && (out["code"] == nil || out["message"] == nil) {
		f.t.Fatalf("missing error code/message on %s %s", method, path)
	}
	if os.Getenv("FLASH_GO_CONTRACT_FIXTURES") == "1" {
		line, err := json.Marshal(object{"method": method, "route": ctx.RoutePattern(), "url": req.URL.RequestURI(), "status": rr.Code, "authenticated": authenticated, "request": in, "response": out})
		if err != nil {
			f.t.Fatal(err)
		}
		fmt.Printf("FLASH_GO_FIXTURE %s\n", line)
	}
	return out
}
func (f fixture) request(method, path string, in object, status int) object {
	f.t.Helper()
	return f.send(method, path, in, status, true)
}

func TestOpenAPIRoutes(t *testing.T) {
	f := contractAPI(t)
	// Routing probes must not be capable of making an external provider call.
	parameter := regexp.MustCompile(`\{[^}]+\}`)
	var covered []string
	err := chi.Walk(f.router.(chi.Routes), func(method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		if !strings.HasPrefix(route, "/v1/") {
			return nil
		}
		status := http.StatusUnauthorized
		if route == "/v1/auth/email-otp/request" || route == "/v1/auth/email-otp/verify" {
			status = http.StatusForbidden
		}
		replaced := parameter.ReplaceAllString(strings.TrimPrefix(route, "/v1"), "fixture")
		f.send(method, replaced, nil, status, false)
		covered = append(covered, method+" "+route)
		return nil
	})
	if err != nil || len(covered) == 0 {
		t.Fatalf("walking public API routes: %v (%d routes)", err, len(covered))
	}
	t.Logf("%d routes with auth checks", len(covered))
}

func TestOpenAPIJourney(t *testing.T) {
	f := contractAPI(t)
	device := f.request("POST", "/auth/sessions/register", object{"clientType": "web"}, 200)
	f.session = device["deviceSessionId"].(string)
	f.request("POST", "/auth/sessions/register", object{"clientType": "android"}, 200)
	if res := f.request("POST", "/auth/sessions/revoke-others", nil, 200); res["revokedCount"] != float64(1) {
		t.Fatalf("other session remained active: %v", res)
	}
	f.request("GET", "/me", nil, 200)
	f.request("POST", "/onboarding/study-plan", object{"displayName": "Minh", "dailyGoalMinutes": 10, "reminderTime": "08:00", "timezone": "Asia/Ho_Chi_Minh"}, 200)
	first := f.request("POST", "/onboarding/first-deck", object{"action": "starter_english"}, 201)
	did := first["deckId"].(string)
	f.request("PATCH", "/me", object{"autoPlayAudio": false, "showKeyboardHints": true}, 200)
	today := f.request("GET", "/study/today", nil, 200)
	if today["state"] != "ready" || first["name"] != "English in Motion" {
		t.Fatalf("starter deck not available: %v", today)
	}
	start := f.request("POST", "/study/sessions", object{"mode": "deck_review", "deckId": did, "newLimit": 2, "reviewLimit": 0}, 201)
	cards := start["cards"].([]any)
	if len(cards) != 2 {
		t.Fatalf("starter review returned %d cards", len(cards))
	}
	sid := start["sessionId"].(string)
	sp := "/study/sessions/" + sid
	cid := cards[0].(object)["cardId"].(string)
	if len(cards[0].(object)["intervalPreviews"].(object)) != 4 {
		t.Fatal("incomplete prefetch")
	}
	f.request("PUT", "/cards/"+cid+"/bookmark", object{"bookmarked": true}, 200)
	event := object{"cardId": cid, "rating": "good", "reviewEventId": "3e494083-b75e-44ce-a111-edfae6e35718", "durationMs": 1234}
	f.request("POST", sp+"/reviews", event, 200)
	if duplicate := f.request("POST", sp+"/reviews", event, 200); duplicate["deduplicated"] != true {
		t.Fatal("duplicate review accepted")
	}
	f.request("POST", sp+"/pause", object{"studyTimeMs": 1234}, 200)
	if resumed := f.request("GET", sp, nil, 200); resumed["currentIndex"] != float64(1) {
		t.Fatal("resume lost cursor")
	}
	f.request("POST", sp+"/undo", nil, 200)
	event["reviewEventId"] = "a92a8a48-405e-42b5-8681-860f707066b7"
	f.request("POST", sp+"/reviews", event, 200)
	if progress := f.request("GET", "/progress/summary?range=7d", nil, 200); progress["reviews"] != float64(1) || progress["recallRatePercent"] != float64(100) {
		t.Fatalf("unexpected progress after undo: %v", progress)
	}
	f.request("GET", "/progress/cards/"+cid+"/timeline", nil, 200)
	f.request("GET", "/progress/difficult", nil, 200)
	f.request("GET", "/progress/history?limit=20", nil, 200)
	f.request("GET", "/progress/upcoming?days=14", nil, 200)

	f.request("GET", "/fsrs-presets", nil, 200)
	p := object{"name": "Focused", "desiredRetention": 0.9, "newCardsPerDay": 10, "maxReviewsPerDay": 80, "relearningSteps": []string{"10m"}}
	preset := f.request("POST", "/fsrs-presets", p, 201)
	p["newCardsPerDay"] = 15
	pid := preset["presetId"].(string)
	f.request("PUT", "/fsrs-presets/"+pid, p, 200)
	f.request("GET", "/note-types", nil, 200)
	custom := f.request("POST", "/note-types", object{"name": "Bird vocabulary", "cloneFromNoteTypeId": "basic"}, 201)
	nt := custom["noteTypeId"].(string)
	tp := "/note-types/" + nt
	added := f.request("POST", tp+"/fields", object{"name": "Memory cue", "type": "text", "showOnSide": "back"}, 201)
	fields := added["fields"].([]any)
	fid := fields[len(fields)-1].(object)["fieldId"].(string)
	slices.Reverse(fields)
	f.request("PUT", tp+"/fields", object{"fields": fields}, 200)
	f.request("DELETE", tp+"/fields/"+fid, nil, 200)
	templ := object{"name": "Extra", "frontBlocks": []object{{"fieldId": "front"}}, "backBlocks": []object{{"fieldId": "back"}}}
	updated := f.request("POST", tp+"/templates", templ, 201)
	templates := updated["templates"].([]any)
	extra := templates[len(templates)-1].(object)["templateId"].(string)
	templ["name"] = "Extra detail"
	f.request("PUT", tp+"/templates/"+extra, templ, 200)

	f.request("GET", "/decks?status=active", nil, 200)
	d := f.request("POST", "/decks", object{"name": "Birds", "defaultNoteTypeId": "basic", "fsrsPresetId": pid}, 201)
	deckID := d["deckId"].(string)
	dp := "/decks/" + deckID
	f.request("PATCH", dp, object{"name": "Bird book"}, 200)
	fieldsIn := object{"front": "swallow", "back": "燕"}
	note := object{"deckId": deckID, "noteTypeId": "basic", "fields": fieldsIn, "tags": []string{"birds"}}
	created := f.request("POST", "/notes", note, 201)
	nid := created["noteId"].(string)
	np := "/notes/" + nid
	fieldsIn["back"] = "a small bird"
	f.request("PUT", np, note, 200)
	f.request("GET", np, nil, 200)
	f.request("POST", "/notes/bulk", object{"noteIds": []string{nid}, "addTags": []string{"spring"}}, 200)
	if notes := f.request("GET", "/notes?tag=spring&limit=10", nil, 200); notes["totalMatching"] != float64(1) {
		t.Fatal("bulk tag not applied")
	}
	f.request("GET", dp, nil, 200)
	input := object{"deckId": deckID, "noteTypeId": "basic", "filename": "birds.csv", "delimiter": "comma", "content": "Front,Back\nswallow,repeat\n,missing\nabsent,\nwarbler,songbird\n"}
	preview := f.request("POST", "/imports/preview", input, 200)
	if preview["duplicateCount"] != float64(1) || len(preview["invalidRows"].([]any)) != 2 {
		t.Fatalf("unexpected preview: %v", preview)
	}
	input["columnMapping"] = preview["suggestedMapping"]
	input["skipInvalidRows"] = true
	input["skipDuplicates"] = true
	committed := f.request("POST", "/imports/commit", input, 201)
	if committed["addedNotes"] != float64(1) || committed["addedCards"] != float64(1) {
		t.Fatalf("unexpected import result: %v", committed)
	}
	f.request("POST", dp+"/export", object{"format": "csv_utf8", "includeMedia": true}, 200)
	f.request("POST", "/account/backup", nil, 200)
	f.request("DELETE", np, nil, 200)
	f.request("GET", "/trash", nil, 200)
	f.request("POST", "/trash/note/"+nid+"/restore", nil, 200)
	f.request("POST", dp+"/archive", nil, 200)
	f.request("POST", dp+"/restore", nil, 200)
	f.request("DELETE", dp, nil, 200)
	f.request("POST", "/trash/deck/"+deckID+"/restore", nil, 200)
	if restored := f.request("GET", dp, nil, 200); restored["noteCount"] != float64(2) {
		t.Fatalf("lost notes on deck restore: %v", restored)
	}

	// The request-side schemas and provider failures are tested without online
	// access. These do not stand in for a successful live upload, AI or OTP.
	f.request("POST", "/media/presign", object{"kind": "image", "mimeType": "image/png", "filename": "bird.png", "source": "upload", "sizeBytes": 72}, 503)
	f.request("POST", "/media/missing/complete", object{}, 404)
	f.request("GET", "/media/search/images?q=bird", nil, 503)
	f.request("GET", "/media/search/audio?q=bird&lang=ja&scope=sentence", nil, 503)
	f.request("POST", "/media/search/images/import", object{"sourceUrl": "https://example.invalid/bird.png", "filename": "bird.png"}, 503)
	f.request("POST", "/media/search/audio/import", object{"sourceUrl": "https://example.invalid/bird.mp3", "filename": "bird.mp3", "accent": "us"}, 503)
	f.request("POST", "/ai/kanji-distractors", object{"word": "自転車", "reading": "じてんしゃ", "meaning": "bicycle", "count": 5, "similarity": "mixed"}, 503)
	f.request("POST", "/ai/cloze-choices", object{"passage": "An owl is a bird.", "gapIndex": 1, "answer": "bird"}, 503)
}
