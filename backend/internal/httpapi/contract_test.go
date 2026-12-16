package httpapi_test

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/namtruong244/flash-go/backend/internal/auth"
	"github.com/namtruong244/flash-go/backend/internal/httpapi"
	"github.com/namtruong244/flash-go/backend/internal/media"
	"github.com/namtruong244/flash-go/backend/internal/store"
	"github.com/namtruong244/flash-go/backend/internal/store/r2"
)

// The optional JSON transcript lets tools/verify_openapi.py validate the actual
// requests and responses against the source YAML, without a listening server,
// a generated copy of the contract, a network call or real credentials.
const fixtureOrigin = "https://app.example.test"

type object = map[string]any
type fixture struct {
	t              *testing.T
	server         *httpapi.Server
	router         http.Handler
	session        string
	probe          string
	idempotencyKey string
}

func contractAPI(t *testing.T) fixture {
	t.Helper()
	// Never inherit release credentials or use an existing tenant in tests.
	for _, key := range []string{"AWS_LAMBDA_RUNTIME_API", "AWS_LAMBDA_FUNCTION_NAME", "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "MEDIA_BASE_URL", "R2_BUCKET", "R2_PRIVATE_BUCKET", "WORKERS_AI_TOKEN", "WORKERS_AI_MODEL", "GEMINI_MODEL", "PEXELS_API_KEY", "TTS_ENABLED", "COGNITO_EMAIL_OTP"} {
		t.Setenv(key, "")
	}
	t.Setenv("FLASH_GO_DEV_AUTH", "1")
	v, err := auth.New(auth.Config{DevAuth: true})
	if err != nil {
		t.Fatal(err)
	}
	// Use a local identity but exercise the real device-session gate.
	server := httpapi.New(store.NewMemory(), v, false, fixtureOrigin, make([]byte, 32))
	return fixture{t: t, server: server, router: server.Router()}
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
	if f.idempotencyKey != "" {
		req.Header.Set("Idempotency-Key", f.idempotencyKey)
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
		line, err := json.Marshal(object{
			"method": method, "route": ctx.RoutePattern(), "url": req.URL.RequestURI(), "status": rr.Code,
			"authenticated": authenticated, "device": f.session != "", "probe": f.probe,
			"request": in, "response": out, "headers": object{"Idempotency-Key": f.idempotencyKey},
		})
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
		f.probe = "bearer"
		f.send(method, replaced, nil, status, false)
		if status == 401 && route != "/v1/auth/sessions/register" {
			f.probe = "device"
			if res := f.request(method, replaced, nil, 401); res["code"] != "device_session_invalid" {
				t.Fatalf("missing device-session guard on %s %s: %v", method, route, res)
			}
		}
		covered = append(covered, method+" "+route)
		return nil
	})
	if err != nil || len(covered) == 0 {
		t.Fatalf("walking public API routes: %v (%d routes)", err, len(covered))
	}
	t.Logf("%d routes with auth checks", len(covered))
}

func TestOpenAPIImportPreflight(t *testing.T) {
	f := contractAPI(t)
	for _, origin := range []string{fixtureOrigin, "https://other.example.test"} {
		req := httptest.NewRequest("OPTIONS", "/v1/imports/commit", nil)
		req.Header.Set("Origin", origin)
		req.Header.Set("Access-Control-Request-Method", "POST")
		req.Header.Set("Access-Control-Request-Headers", "authorization,content-type,x-device-session-id,idempotency-key")
		rr := httptest.NewRecorder()
		f.router.ServeHTTP(rr, req)
		if rr.Code != http.StatusNoContent {
			t.Fatalf("preflight status %d", rr.Code)
		}
		allowed := rr.Header().Get("Access-Control-Allow-Origin")
		if origin != fixtureOrigin {
			if allowed != "" {
				t.Fatal("unexpected cross-origin access")
			}
			continue
		}
		if allowed != origin {
			t.Fatal("web origin missing from preflight")
		}
		headers := strings.ToLower(rr.Header().Get("Access-Control-Allow-Headers"))
		for _, h := range strings.Split(req.Header.Get("Access-Control-Request-Headers"), ",") {
			if !slices.Contains(strings.Split(strings.ReplaceAll(headers, " ", ""), ","), h) {
				t.Fatalf("preflight missing %s", h)
			}
		}
	}
}

func exportedFile(t *testing.T, result object, want string) []byte {
	t.Helper()
	data, ok := strings.CutPrefix(result["downloadUrl"].(string), "data:application/zip;base64,")
	if !ok {
		t.Fatal("expected an offline ZIP")
	}
	raw, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		t.Fatal(err)
	}
	z, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		t.Fatal(err)
	}
	f, err := z.Open(want)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	b, err := io.ReadAll(f)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestOpenAPIJourney(t *testing.T) {
	f := contractAPI(t)
	device := f.request("POST", "/auth/sessions/register", object{"clientType": "web"}, 200)
	f.session = device["deviceSessionId"].(string)
	other := f
	other.session = f.request("POST", "/auth/sessions/register", object{"clientType": "android"}, 200)["deviceSessionId"].(string)
	if res := f.request("POST", "/auth/sessions/revoke-others", nil, 200); res["revokedCount"] != float64(1) {
		t.Fatalf("other session remained active: %v", res)
	}
	if res := other.request("GET", "/me", nil, 401); res["code"] != "device_session_invalid" {
		t.Fatalf("revoked device retained access: %v", res)
	}
	f.request("GET", "/me", nil, 200)
	if empty := f.request("GET", "/study/today", nil, 200); empty["state"] != "caught_up" || empty["primaryDeck"] != nil {
		t.Fatalf("unexpected empty dashboard: %v", empty)
	}
	f.request("GET", "/notes?cursor=not-a-known-cursor", nil, 400)
	f.request("POST", "/trash/note/not-a-note/restore", nil, 404)
	f.request("POST", "/study/sessions", object{"mode": "difficult_practice"}, 409)
	zone := "Asia/Ho_Chi_Minh"
	if time.Now().UTC().Hour() == 20 {
		zone = "UTC"
	} // keep Again inside the current study day
	f.request("POST", "/onboarding/study-plan", object{"displayName": "Minh", "dailyGoalMinutes": 10, "reminderTime": "08:00", "timezone": zone}, 200)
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
	event := object{"cardId": cid, "rating": "easy", "reviewEventId": "3e494083-b75e-44ce-a111-edfae6e35718", "durationMs": 1234}
	f.request("POST", sp+"/reviews", event, 200)
	if duplicate := f.request("POST", sp+"/reviews", event, 200); duplicate["deduplicated"] != true {
		t.Fatal("duplicate review accepted")
	}
	f.request("POST", sp+"/pause", object{"studyTimeMs": 1234}, 200)
	if paused := f.request("GET", "/study/today", nil, 200); paused["state"] != "resume" || paused["resumableSession"].(object)["sessionId"] != sid {
		t.Fatalf("dashboard missing paused session: %v", paused)
	}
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
	secondCard := cards[1].(object)["cardId"].(string)
	event = object{"cardId": secondCard, "rating": "again", "reviewEventId": "2dda6c74-c517-4542-9e0d-c79cc2a1c502", "durationMs": 400}
	failed := f.request("POST", sp+"/reviews", event, 200)
	if failed["completed"] != false || failed["sessionSummary"] != nil || failed["requeueCard"].(object)["cardId"] != secondCard {
		t.Fatalf("Again did not requeue the failed card: %v", failed)
	}
	event = object{"cardId": secondCard, "rating": "easy", "reviewEventId": "1dda6c74-c517-4542-9e0d-c79cc2a1c503", "durationMs": 250,
		"expectedCardEventId": failed["requeueCard"].(object)["cardEventId"], "expectedRequeue": false}
	if reviewed := f.request("POST", sp+"/reviews", event, 200); reviewed["completed"] != true || reviewed["sessionSummary"].(object)["recallRatio"] != 2.0/3 {
		t.Fatalf("unexpected completed session: %v", reviewed)
	}
	f.request("POST", sp+"/pause", object{"studyTimeMs": 1634}, 409)
	difficult := f.request("GET", "/progress/difficult", nil, 200)["cards"].([]any)
	if len(difficult) != 1 || difficult[0].(object)["cardId"] != secondCard {
		t.Fatalf("wrong difficult cards: %v", difficult)
	}
	practice := f.request("POST", "/study/sessions", object{"mode": "difficult_practice"}, 201)
	if practice["totalCards"] != float64(1) || practice["cards"].([]any)[0].(object)["cardId"] != secondCard {
		t.Fatalf("difficult practice did not use today's Again: %v", practice)
	}
	history := f.request("GET", "/progress/history?limit=2", nil, 200)
	next := f.request("GET", "/progress/history?limit=1&cursor="+history["nextCursor"].(string), nil, 200)
	if next["nextCursor"] != nil || next["reviews"].([]any)[0].(object)["cardId"] != cid {
		t.Fatalf("invalid next page: %v", next)
	}
	if upcoming := f.request("GET", "/progress/upcoming", nil, 200); len(upcoming["days"].([]any)) != 14 {
		t.Fatal("default forecast should cover 14 days")
	}

	f.request("GET", "/fsrs-presets", nil, 200)
	p := object{"name": "Focused", "desiredRetention": 0.9, "newCardsPerDay": 10, "maxReviewsPerDay": 80, "relearningSteps": []string{"10m"}}
	create := f
	create.idempotencyKey = "preset:create-1"
	preset := create.request("POST", "/fsrs-presets", p, 201)
	if replay := create.request("POST", "/fsrs-presets", p, 201); !reflect.DeepEqual(preset, replay) {
		t.Fatal("a retried create must recover the same preset")
	}
	p["newCardsPerDay"] = 15
	create.request("POST", "/fsrs-presets", p, 409)
	pid := preset["presetId"].(string)
	p["applyToExistingNow"] = true
	update := f
	update.idempotencyKey = "preset:update-1"
	savedPreset := update.request("PUT", "/fsrs-presets/"+pid, p, 200)
	if savedPreset["rescheduledCount"] != float64(0) {
		t.Fatalf("unassigned preset rescheduled existing cards: %v", savedPreset)
	}
	if replay := update.request("PUT", "/fsrs-presets/"+pid, p, 200); !reflect.DeepEqual(savedPreset, replay) {
		t.Fatal("a retried preset update must recover the same receipt")
	}
	p["newCardsPerDay"] = 25
	update.request("PUT", "/fsrs-presets/"+pid, p, 409)
	presets := f.request("GET", "/fsrs-presets", nil, 200)["presets"].([]any)
	if len(presets) != 2 || !slices.ContainsFunc(presets, func(row any) bool {
		return row.(object)["presetId"] == pid && row.(object)["newCardsPerDay"] == float64(15)
	}) {
		t.Fatal("retry or conflicting request duplicated a preset or changed its settings")
	}
	f.request("GET", "/note-types", nil, 200)
	custom := f.request("POST", "/note-types", object{"name": "Bird vocabulary", "cloneFromNoteTypeId": "basic"}, 201)
	nt := custom["noteTypeId"].(string)
	tp := "/note-types/" + nt
	added := f.request("POST", tp+"/fields", object{"name": "Memory cue", "type": "text", "showOnSide": "back"}, 201)
	fields := added["fields"].([]any)
	fid := fields[len(fields)-1].(object)["fieldId"].(string)
	slices.Reverse(fields)
	fields[0].(object)["name"] = "Reminder"
	fields[0].(object)["type"] = "rich_text"
	fields[0].(object)["required"] = true
	fields[0].(object)["hideWhenEmpty"] = false
	saved := f.request("PUT", tp+"/fields", object{"fields": fields}, 200)["fields"].([]any)[0].(object)
	if saved["fieldId"] != fid || saved["name"] != "Reminder" || saved["type"] != "rich_text" || saved["required"] != true || saved["hideWhenEmpty"] != false {
		t.Fatalf("field settings not persisted: %v", saved)
	}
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
	importer := f
	importer.idempotencyKey = "contract.fixture:import_01-A"
	committed := importer.request("POST", "/imports/commit", input, 201)
	if committed["addedNotes"] != float64(1) || committed["addedCards"] != float64(1) || committed["skippedInvalidRows"] != float64(2) || !reflect.DeepEqual(committed["skippedDuplicates"], []any{"swallow"}) {
		t.Fatalf("unexpected import result: %v", committed)
	}
	if replay := importer.request("POST", "/imports/commit", input, 201); !reflect.DeepEqual(committed, replay) {
		t.Fatalf("retry changed the import receipt: %v", replay)
	}
	input["content"] = "Front,Back\nmagpie,bird\n"
	importer.request("POST", "/imports/commit", input, 409)
	if notes := f.request("GET", "/notes?deckId="+deckID, nil, 200); notes["totalMatching"] != float64(2) {
		t.Fatalf("retry or conflicting request mutated the library: %v", notes)
	}
	// Never expose inline data on a production-configured API without storage.
	f.request("POST", dp+"/export", object{"format": "csv_utf8", "includeMedia": true}, 503)
	exporter := f
	exporter.router = f.server.WithMediaStore(&fixtureMedia{}).Router()
	export := exporter.request("POST", dp+"/export", object{"format": "csv_utf8", "includeMedia": true}, 200)
	exported := exportedFile(t, export, "Bird-book.csv")
	csvRows, err := csv.NewReader(bytes.NewReader(exported)).ReadAll()
	if err != nil || len(csvRows) != 3 || !bytes.Contains(exported, []byte("warbler")) || !bytes.Contains(exported, []byte("swallow")) {
		t.Fatalf("missing imported or edited note in exported CSV: %v", err)
	}
	f.request("PATCH", "/me", object{"geminiApiKey": syntheticKey}, 200)
	backup := exportedFile(t, exporter.request("POST", "/account/backup", nil, 200), "account.json")
	var snapshot map[string][]object
	if err := json.Unmarshal(backup, &snapshot); err != nil {
		t.Fatal(err)
	}
	for _, section := range []string{"deck", "note", "noteType", "card", "preset", "profile", "review"} {
		if len(snapshot[section]) == 0 {
			t.Fatalf("empty account backup section: %s", section)
		}
	}
	for _, sensitive := range []string{syntheticKey, "encryptedGeminiKey", "deviceSessionId", "tokenFamily", "accessToken"} {
		if bytes.Contains(backup, []byte(sensitive)) {
			t.Fatal("backup contained private credential or device metadata")
		}
	}
	f.request("PATCH", "/me", object{"geminiApiKey": nil}, 200)
	f.request("DELETE", np, nil, 200)
	f.request("GET", "/trash", nil, 200)
	f.request("POST", "/trash/note/"+nid+"/restore", nil, 200)
	f.request("POST", dp+"/archive", nil, 200)
	f.request("POST", dp+"/restore", nil, 200)
	f.request("DELETE", dp, nil, 200)
	f.request("GET", dp, nil, 404)
	f.request("GET", "/trash", nil, 200)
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
	f.request("POST", "/ai/image-prompt", object{"word": "bat", "meaning": "baseball bat"}, 503)
	f.request("POST", "/ai/anki-vocabulary", object{"word": "bat"}, 503)
	f.request("POST", "/ai/image-prompt", object{"word": "bat", "meaning": "", "example": ""}, 400)
}

// These clients use http.DefaultTransport. Do not parallelize this test or
// issue real requests: any unexpected provider or payload fails closed.
// R2's dedicated S3 transport is not intercepted; exercise offline signing
// only. Full object reads/writes are separate tests in internal/store/r2.
const syntheticKey = "synthetic-gemini-key-for-fixtures"

type contractProviders struct {
	quota                     bool
	workersCalls, geminiCalls int
	photo                     []byte
	assetFetches              int
}

func (mock *contractProviders) RoundTrip(req *http.Request) (*http.Response, error) {
	if req.Body != nil {
		defer req.Body.Close()
	}
	respond := func(mime, body string) (*http.Response, error) {
		return &http.Response{
			StatusCode: 200, Status: "200 OK", Header: http.Header{"Content-Type": []string{mime}},
			Body: io.NopCloser(strings.NewReader(body)), ContentLength: int64(len(body)), Request: req,
		}, nil
	}
	if req.URL.String() == fixturePhoto || req.URL.String() == fixtureVoice {
		mock.assetFetches++
		if req.Method != "GET" || req.Header.Get("Authorization") != "" {
			return nil, fmt.Errorf("discovery credentials must not be forwarded to assets")
		}
		if req.URL.String() == fixturePhoto {
			return respond("image/jpeg", string(mock.photo))
		}
		return respond("audio/mpeg", fixtureMP3)
	}
	switch req.URL.Host {
	case "cognito-idp.us-east-1.amazonaws.com":
		switch req.Header.Get("X-Amz-Target") {
		case "AWSCognitoIdentityProviderService.InitiateAuth":
			return respond("application/x-amz-json-1.1", `{"Session":"synthetic-session","ChallengeName":"EMAIL_OTP"}`)
		case "AWSCognitoIdentityProviderService.RespondToAuthChallenge":
			return respond("application/x-amz-json-1.1", `{"AuthenticationResult":{"AccessToken":"synthetic-access","ExpiresIn":3600}}`)
		}
	case "api.pexels.com":
		return respond("application/json", `{"photos":[{"id":1,"photographer":"Sam","src":{"medium":"https://images.pexels.com/photos/1/photo.jpeg","large":"https://images.pexels.com/photos/1/photo.jpeg"}}]}`)
	case "api.dictionaryapi.dev":
		return respond("application/json", `[{"word":"hello","phonetics":[{"audio":"https://api.dictionaryapi.dev/media/pronunciations/en/hello-uk.mp3","text":"/hello/"}]}]`)
	case "generativelanguage.googleapis.com":
		mock.geminiCalls++
		if req.Header.Get("X-Goog-Api-Key") != syntheticKey || req.Header.Get("Authorization") != "" {
			return nil, fmt.Errorf("incorrect Gemini credentials")
		}
		choices := `{"suggestions":[{"text":"dives","rationale":"Use the past tense."}],"excludedNote":"Dove is also valid."}`
		body, err := io.ReadAll(req.Body)
		if err != nil {
			return nil, err
		}
		if bytes.Contains(body, []byte("Vietnamese learner")) {
			if !bytes.Contains(body, []byte("come across")) || !bytes.Contains(body, []byte("old photo")) || bytes.Contains(body, []byte(syntheticKey)) {
				return nil, fmt.Errorf("incorrect vocabulary request")
			}
			choices = `{"suggestions":[{"meaning":"tình cờ bắt gặp","example":"Did you come across an old photo?","ipa":"/kʌm əˈkrɔs/"}]}`
		}
		if bytes.Contains(body, []byte("short, concrete scene")) {
			if req.URL.Path != "/v1beta/models/gemini-3.5-flash-lite:generateContent" ||
				!bytes.Contains(body, []byte("baseball bat")) || bytes.Contains(body, []byte("image/png")) {
				return nil, fmt.Errorf("image prompt must call the specified text model with sense data")
			}
			choices = `{"scene":"A wooden baseball bat beside a baseball."}`
		}

		data, err := json.Marshal(object{"candidates": []object{{"content": object{"parts": []object{{"text": choices}}}}}})
		if err != nil {
			return nil, err
		}
		return respond("application/json", string(data))
	case "api.cloudflare.com":
		mock.workersCalls++
		if req.Header.Get("X-Goog-Api-Key") != "" || req.Header.Get("Authorization") != "Bearer fixture" {
			return nil, fmt.Errorf("incorrect Workers AI credentials")
		}
		if mock.quota {
			res, err := respond("application/json", "{}")
			res.StatusCode, res.Status = 429, "429 Too Many Requests"
			return res, err
		}
		body, err := io.ReadAll(req.Body)
		if err != nil {
			return nil, err
		}
		if bytes.Contains(body, []byte("火")) {
			return respond("application/json", `{"success":true,"result":{"response":{"targets":[{"kanji":"火","reading":"ひ","gloss":"fire"}],"suggestions":[{"kanji":"水","gloss":"water","similarityType":"meaning","targetIndex":0}]}}}`)
		}
		if bytes.Contains(body, []byte("dived")) {
			return respond("application/json", `{"success":true,"result":{"response":{"suggestions":[{"text":"dives","rationale":"Use the past tense."}],"excludedNote":"Dove is also valid."}}}`)
		}
	}
	return nil, fmt.Errorf("unexpected provider request: %s %s", req.Method, req.URL.Host)
}

func TestOpenAPIProviders(t *testing.T) {
	original := http.DefaultTransport
	mock := &contractProviders{}
	http.DefaultTransport = mock
	t.Cleanup(func() { http.DefaultTransport = original })
	f := contractAPI(t)
	v, err := auth.New(auth.Config{
		Region: "us-east-1", UserPoolID: "us-east-1_fixture", ClientID: "fixture",
		EmailOTP: true, AllowedEmails: "invite@example.test", AESKey: make([]byte, 32),
	})
	if err != nil {
		t.Fatal(err)
	}
	public := fixture{t: t, router: httpapi.New(store.NewMemory(), v, false, "", nil).Router()}
	public.send("POST", "/auth/email-otp/request", object{"email": "not-invited@example.test"}, 403, false)
	email := "invite@example.test"
	r := public.send("POST", "/auth/email-otp/request", object{"email": email}, 202, false)
	otp := object{"email": email, "code": "123456", "challenge": "invalid-challenge"}
	public.send("POST", "/auth/email-otp/verify", otp, 403, false)
	otp["challenge"] = r["challenge"]
	result := public.send("POST", "/auth/email-otp/verify", otp, 200, false)
	if result["accessToken"] != "synthetic-access" {
		t.Fatal("missing access token")
	}

	f.session = f.request("POST", "/auth/sessions/register", object{"clientType": "web"}, 200)["deviceSessionId"].(string)
	t.Setenv("R2_ACCOUNT_ID", strings.Repeat("a", 32))
	t.Setenv("R2_ACCESS_KEY_ID", "fixture")
	t.Setenv("R2_SECRET_ACCESS_KEY", "fixture")
	t.Setenv("R2_BUCKET", "test-media")
	t.Setenv("MEDIA_BASE_URL", "https://media.example.test")
	t.Setenv("WORKERS_AI_TOKEN", "fixture")
	t.Setenv("PEXELS_API_KEY", "fixture")
	upload := f.request("POST", "/media/presign", object{"kind": "image", "filename": "bird.png", "mimeType": "image/png", "source": "upload", "sizeBytes": 72}, 200)
	if !strings.Contains(upload["uploadUrl"].(string), "/test-media-private/pending/") {
		t.Fatal("upload should target the staging bucket")
	}
	for _, path := range []string{"/media/search/images?q=bird", "/media/search/audio?q=hello&lang=en&scope=word"} {
		if search := f.request("GET", path, nil, 200); len(search["results"].([]any)) != 1 {
			t.Fatalf("missing discovery result: %s", path)
		}
	}
	f.request("POST", "/ai/kanji-distractors", object{"word": "火", "reading": "ひ", "meaning": "fire", "count": 1, "similarity": "mixed"}, 200)
	cloze := object{"passage": "She {{c1::dived}} yesterday", "gapIndex": 1, "answer": "dived", "count": 1}
	f.request("POST", "/ai/cloze-choices", cloze, 200)
	mock.quota = true
	if result := f.request("POST", "/ai/cloze-choices", cloze, 429); result["code"] != "ai_quota" || mock.geminiCalls != 0 {
		t.Fatal("provider quota must not trigger BYOK without a saved key")
	}
	profile := f.request("PATCH", "/me", object{"aiProvider": "workers_ai", "geminiApiKey": syntheticKey}, 200)
	if profile["geminiKeyConfigured"] != true || profile["geminiKeyHint"] == syntheticKey || profile["geminiApiKey"] != nil || profile["encryptedGeminiKey"] != nil {
		t.Fatal("provider key configuration or redaction failed")
	}
	if scene := f.request("POST", "/ai/image-prompt", object{"word": "bat", "meaning": "baseball bat"}, 200); scene["providerUsed"] != "gemini_byok" || scene["scene"] != "A wooden baseball bat beside a baseball." {
		t.Fatal("incorrect scene", scene)
	}
	vocab := f.request("POST", "/ai/anki-vocabulary", object{"word": "come across", "context": "old photo"}, 200)
	if vocab["demo"] != nil || len(vocab["suggestions"].([]any)) != 1 {
		t.Fatal("incorrect vocabulary response", vocab)
	}
	geminiBefore := mock.geminiCalls
	before := mock.workersCalls
	if result := f.request("POST", "/ai/cloze-choices", cloze, 200); result["providerUsed"] != "gemini_byok" || mock.workersCalls != before+1 || mock.geminiCalls != geminiBefore+1 {
		t.Fatal("quota should fall back from Workers AI to configured Gemini once")
	}
	cloze["providerOverride"] = "workers_ai"
	if result := f.request("POST", "/ai/cloze-choices", cloze, 429); result["code"] != "ai_quota" || mock.workersCalls != before+2 || mock.geminiCalls != geminiBefore+1 {
		t.Fatal("explicit override silently switched provider")
	}
}

const (
	fixturePhoto = "https://images.pexels.com/photos/1/photo.jpeg"
	fixtureVoice = "https://api.dictionaryapi.dev/media/pronunciations/en/hello-uk.mp3"
	fixtureMP3   = "\xff\xfb\x90\x64"
	fixtureCDN   = "https://media.example.test/"
)

// fixtureMedia serves exactly one synthetic owner and one direct upload
// reservation. Nothing is shared between tests or sent to storage providers.
type fixtureMedia struct {
	pendingID, pendingMime string
	pendingSize            int64
	staged                 []byte
	objects                map[string][]byte
}

func (m *fixtureMedia) Presign(_ context.Context, owner, id, mime string, size int64) (r2.Upload, error) {
	if owner != "dev" || id == "" || m.pendingID != "" || media.Ext(mime) == "" || size <= 0 || size > media.MaxBytes {
		return r2.Upload{}, media.ErrInvalid
	}
	m.pendingID, m.pendingMime, m.pendingSize = id, mime, size
	key := owner + "/" + id + "." + media.Ext(mime)
	return r2.Upload{Key: key, PublicURL: fixtureCDN + key, UploadURL: "https://stage.example.test/" + key, ExpiresAt: time.Now().UTC().Add(5 * time.Minute)}, nil
}

func (m *fixtureMedia) Complete(ctx context.Context, owner, id, mime string, size int64) error {
	if id != m.pendingID || mime != m.pendingMime || size != m.pendingSize || size != int64(len(m.staged)) {
		return media.ErrInvalid
	}
	if _, _, err := m.Put(ctx, owner, id, mime, m.staged); err != nil {
		return err
	}
	m.pendingID = ""
	m.staged = nil
	return nil
}

func (m *fixtureMedia) Put(_ context.Context, owner, id, mime string, data []byte) (string, string, error) {
	key := owner + "/" + id + "." + media.Ext(mime)
	if owner != "dev" || id == "" || strings.ContainsAny(id, "/.") || m.objects[key] != nil || media.Check(data, mime) != nil {
		return "", "", media.ErrInvalid
	}
	if m.objects == nil {
		m.objects = make(map[string][]byte)
	}
	m.objects[key] = bytes.Clone(data)
	return key, fixtureCDN + key, nil
}

func (m *fixtureMedia) Get(_ context.Context, owner, key string) ([]byte, error) {
	if owner != "dev" || !strings.HasPrefix(key, owner+"/") || m.objects[key] == nil {
		return nil, media.ErrInvalid
	}
	return bytes.Clone(m.objects[key]), nil
}

func (m *fixtureMedia) Export(_ context.Context, owner, name string, stream io.Reader) (string, time.Time, error) {
	if owner != "dev" || !strings.HasSuffix(name, ".zip") {
		return "", time.Time{}, media.ErrInvalid
	}
	data, err := io.ReadAll(io.LimitReader(stream, media.MaxBytes+1))
	if err != nil || len(data) > media.MaxBytes {
		return "", time.Time{}, media.ErrInvalid
	}
	return "data:application/zip;base64," + base64.StdEncoding.EncodeToString(data), time.Now().UTC().Add(5 * time.Minute), nil
}

func TestOpenAPIMedia(t *testing.T) {
	var photo bytes.Buffer
	if err := jpeg.Encode(&photo, image.NewRGBA(image.Rect(0, 0, 10, 8)), nil); err != nil {
		t.Fatal(err)
	}
	mock := &contractProviders{photo: photo.Bytes()}
	original := http.DefaultTransport
	http.DefaultTransport = mock
	t.Cleanup(func() { http.DefaultTransport = original })

	f := contractAPI(t)
	files := &fixtureMedia{}
	f.router = f.server.WithMediaStore(files).Router()
	f.session = f.request("POST", "/auth/sessions/register", object{"clientType": "web"}, 200)["deviceSessionId"].(string)

	// Reject the wrong kind before even reserving an upload.
	presign := object{"kind": "image", "mimeType": "audio/mpeg", "filename": "photo.jpg", "source": "upload", "sizeBytes": photo.Len()}
	f.request("POST", "/media/presign", presign, 400)
	presign["mimeType"] = "image/jpeg"
	reservation := f.request("POST", "/media/presign", presign, 200)
	path := "/media/" + reservation["mediaId"].(string) + "/complete"
	files.staged = make([]byte, photo.Len())
	f.request("POST", path, object{}, 400) // Same size, different file signature.
	files.staged = photo.Bytes()
	inactive := f
	inactive.session = "inactive-device"
	inactive.request("POST", path, object{}, 401)
	f.request("POST", path, object{"audioMeta": object{"accent": "us"}}, 400)
	if len(files.objects) != 0 {
		t.Fatal("invalid completion published an asset")
	}
	complete := f.request("POST", path, object{}, 200)
	if complete["publicUrl"] != reservation["publicUrl"] || complete["mediaId"] != reservation["mediaId"] || complete["complete"] != true || complete["objectKey"] != nil || complete["ttl"] != nil {
		t.Fatalf("unexpected completion response: %v", complete)
	}
	if retry := f.request("POST", path, nil, 200); !reflect.DeepEqual(complete, retry) {
		t.Fatalf("completion retry changed metadata: %v", retry)
	}

	imgPath, audioPath := "/media/search/images/import", "/media/search/audio/import"
	f.request("POST", imgPath, object{"sourceUrl": "https://example.invalid/photo.jpeg", "filename": "photo.jpg"}, 400)
	f.request("POST", audioPath, object{"sourceUrl": fixturePhoto, "filename": "hello.mp3", "accent": "uk"}, 400)
	if mock.assetFetches != 0 || len(files.objects) != 1 {
		t.Fatal("invalid import source reached a provider or wrote an object")
	}
	crop := object{"x": 0, "y": 0, "width": 0.5, "height": 0.5}
	img := f.request("POST", imgPath, object{"sourceUrl": fixturePhoto, "filename": "bird.jpg", "cropMeta": crop}, 201)
	voice := f.request("POST", audioPath, object{"sourceUrl": fixtureVoice, "filename": "hello.mp3", "accent": "uk", "ipa": "/hello/"}, 201)
	if mock.assetFetches != 2 || len(files.objects) != 3 || voice["audioMeta"].(object)["accent"] != "uk" || img["cropMeta"].(object)["width"] != 0.5 {
		t.Fatal("media imports missing assets or metadata")
	}
	for _, item := range []object{complete, img, voice} {
		key := strings.TrimPrefix(item["publicUrl"].(string), fixtureCDN)
		if item["complete"] != true || item["objectKey"] != nil || item["ttl"] != nil || item["sizeBytes"] != float64(len(files.objects[key])) {
			t.Fatalf("invalid stored media response: %v", item)
		}
	}
	backup := f.request("POST", "/account/backup", nil, 200)
	photoBytes := exportedFile(t, backup, "media/"+img["mediaId"].(string)+".jpg")
	if cfg, err := jpeg.DecodeConfig(bytes.NewReader(photoBytes)); err != nil || cfg.Width != 5 || cfg.Height != 4 {
		t.Fatal("incorrect archived crop")
	}
	if clip := exportedFile(t, backup, "media/"+voice["mediaId"].(string)+".mp3"); string(clip) != fixtureMP3 {
		t.Fatal("archived pronunciation does not match the imported clip")
	}
}
