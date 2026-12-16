package httpapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func demoTestEnv(t *testing.T) {
	t.Helper()
	for _, k := range []string{"DYNAMODB_TABLE", "DYNAMODB_ENDPOINT", "FLASH_GO_LOCAL_DATA", "AWS_LAMBDA_FUNCTION_NAME", "LISTEN_ADDR", "FLASH_GO_DEMO_ORIGIN"} {
		t.Setenv(k, "")
	}
	t.Setenv("FLASH_GO_DEMO", "1")
	t.Setenv("FLASH_GO_DEV_AUTH", "1")
	// A demo with ambient production configuration still only uses fixtures.
	t.Setenv("SSM_PREFIX", "/do-not-load-production")
	t.Setenv("WORKERS_AI_TOKEN", "unused-demo-fixture")
	t.Setenv("R2_ACCESS_KEY_ID", "unused-demo-fixture")
}
func demoRequest(handler http.Handler, method, path, token, peer string, body []byte, typ string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, bytes.NewReader(body))
	r.RemoteAddr = peer
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	if typ != "" {
		r.Header.Set("Content-Type", typ)
	}
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	return w
}
func TestDemoIsLoopbackOnlyAndNeverUsesExistingStorage(t *testing.T) {
	demoTestEnv(t)
	for _, tt := range []struct{ key, value string }{
		{"FLASH_GO_DEV_AUTH", "0"}, {"LISTEN_ADDR", "0.0.0.0:8080"}, {"DYNAMODB_TABLE", "real-table"},
		{"DYNAMODB_ENDPOINT", "http://127.0.0.1:8000"}, {"FLASH_GO_LOCAL_DATA", "/real/path"},
		{"AWS_LAMBDA_FUNCTION_NAME", "production"}, {"FLASH_GO_DEMO_ORIGIN", "https://outside.example"},
	} {
		t.Run(tt.key, func(t *testing.T) {
			t.Setenv(tt.key, tt.value)
			if _, e := FromEnv(t.Context(), false); e == nil {
				t.Fatal("unsafe demo configuration was accepted")
			}
		})
	}
	if _, e := FromEnv(t.Context(), true); e == nil {
		t.Fatal("demo enabled in Lambda")
	}
	s, e := FromEnv(t.Context(), false)
	if e != nil {
		t.Fatal(e)
	}
	r := s.Router()
	if x := demoRequest(r, "GET", "/v1/demo/status", "", "192.0.2.8:4567", nil, ""); x.Code != 404 {
		t.Fatalf("nonlocal demo endpoint: %d", x.Code)
	}
	if x := demoRequest(r, "GET", "/v1/me", "", "127.0.0.1:4567", nil, ""); x.Code != 401 {
		t.Fatalf("business API auth bypassed: %d", x.Code)
	}
	t.Setenv("FLASH_GO_DEMO", "0")
	// Use the normal local server without testing any configured SSM.
	t.Setenv("SSM_PREFIX", "")
	normal, e := FromEnv(t.Context(), false)
	if e != nil {
		t.Fatal(e)
	}
	if x := demoRequest(normal.Router(), "GET", "/v1/demo/status", "", "127.0.0.1:4567", nil, ""); x.Code != 404 {
		t.Fatal("demo endpoint leaked into normal server")
	}
}
func TestDemoSeedRecordsAndMediaRoundTrip(t *testing.T) {
	demoTestEnv(t)
	s, e := FromEnv(t.Context(), false)
	if e != nil {
		t.Fatal(e)
	}
	r := s.Router()
	request := func(method, path string, body M, status int) M {
		t.Helper()
		var raw []byte
		if body != nil {
			raw, _ = json.Marshal(body)
		}
		w := demoRequest(r, method, path, "dev", "127.0.0.1:4500", raw, "application/json")
		if w.Code != status {
			t.Fatalf("%s %s: %d %s", method, path, w.Code, w.Body.String())
		}
		var result M
		if e := json.Unmarshal(w.Body.Bytes(), &result); e != nil {
			t.Fatal(e)
		}
		return result
	}
	status := request("GET", "/v1/demo/status", nil, 200)
	if !flag(status, "seeded") || str(status, "browserKey") == "" {
		t.Fatal(status)
	}
	user := request("GET", "/v1/me", nil, 200)
	if !flag(user, "onboardingCompleted") || str(user, "email") != "demo@example.test" {
		t.Fatal(user)
	}
	if n := num(request("GET", "/v1/progress/summary", nil, 200), "reviews"); n != 3 {
		t.Fatal(n)
	}
	if n := len(rows(request("GET", "/v1/trash", nil, 200)["items"])); n < 1 {
		t.Fatal("no seeded trash")
	}
	for word, count := range map[string]int{"BAT": 2, " come    across ": 1, "keep up": 1, "hello": 1, "no such sample": 0} {
		result := request("POST", "/v1/ai/anki-vocabulary", M{"word": word}, 200)
		if !flag(result, "demo") || result["suggestions"] == nil || len(rows(result["suggestions"])) != count {
			t.Fatal(word, result)
		}
	}
	for _, invalid := range []M{{"word": " "}, {"word": 5}, {"word": "bat", "context": nil}, {"word": "bat", "privateNotes": "omit"}} {
		request("POST", "/v1/ai/anki-vocabulary", invalid, 400)
	}
	audio := demoTone()
	presign := request("POST", "/v1/media/presign", M{"kind": "audio", "mimeType": "audio/wav", "filename": "sample.wav", "sizeBytes": len(audio), "source": "upload"}, 200)
	key := str(presign, "mediaId")
	path := "/v1/demo/media/" + key
	if x := demoRequest(r, "PUT", path, "", "127.0.0.1:4500", []byte("broken data"), "audio/wav"); x.Code != 400 {
		t.Fatal(x.Code)
	}
	if x := demoRequest(r, "PUT", path, "", "127.0.0.1:4500", audio, "audio/wav"); x.Code != 204 {
		t.Fatalf("%d %s", x.Code, x.Body.String())
	}
	request("POST", "/v1/media/"+key+"/complete", M{}, 200)
	if x := demoRequest(r, "GET", path, "", "127.0.0.1:4500", nil, ""); x.Code != 200 || !bytes.Equal(x.Body.Bytes(), audio) {
		t.Fatal("media fixture bytes changed")
	}

	for _, mediaPath := range []string{"/v1/demo/audio", path} {
		req := httptest.NewRequest(http.MethodGet, mediaPath, nil)
		req.RemoteAddr = "127.0.0.1:4500"
		req.Header.Set("Range", "bytes=44-127")
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusPartialContent ||
			w.Header().Get("Content-Range") != fmt.Sprintf("bytes 44-127/%d", len(audio)) ||
			w.Header().Get("Content-Type") != "audio/wav" ||
			!bytes.Equal(w.Body.Bytes(), audio[44:128]) {
			t.Fatalf("invalid WAV range for %s: status %d, headers %v", mediaPath, w.Code, w.Header())
		}
	}
	if zip := str(request("POST", "/v1/account/backup", nil, 200), "downloadUrl"); !strings.HasPrefix(zip, "data:application/zip;base64,") {
		t.Fatal("expected local ZIP")
	}
	for _, tt := range []struct {
		path string
		want int
	}{
		{"images?q=%20BIRD%20", 1}, {"images?q=spaceship", 0}, {"images?q=bird&page=2", 0},
		{"audio?q=bird&lang=en&scope=word", 1}, {"audio?q=spaceship&lang=en", 0},
		{"audio?q=bird&lang=ja", 0}, {"audio?q=bird&lang=en&scope=sentence", 0},
	} {
		result := request("GET", "/v1/media/search/"+tt.path, nil, 200)
		if got, ok := result["results"].([]any); !ok || len(got) != tt.want {
			t.Fatalf("search %s returned %v, wanted %d results", tt.path, result, tt.want)
		} else if tt.want == 1 && strings.HasPrefix(tt.path, "audio") {
			tone := got[0].(map[string]any)
			if tone["accent"] != "other" || tone["label"] != "Demo test tone (not pronunciation)" {
				t.Fatal("sample was labelled as real pronunciation", tone)
			}
		}
	}
	img := request("POST", "/v1/media/search/images/import", M{"sourceUrl": s.demo.imageURL(), "filename": "image.jpg"}, 201)
	if str(img, "mimeType") != "image/jpeg" || str(img, "filename") != "image.jpg" {
		t.Fatal(img)
	}
	crop := request("POST", "/v1/media/search/images/import", M{"sourceUrl": s.demo.imageURL(), "filename": "image.png", "cropMeta": M{"x": .2, "y": .2, "width": .3, "height": .3}}, 201)
	if str(crop, "filename") != "image.jpg" || str(crop, "mimeType") != "image/jpeg" || num(crop, "sizeBytes") >= num(img, "sizeBytes") {
		t.Fatal("crop wasn't applied", crop)
	}
	request("POST", "/v1/media/search/images/import", M{"sourceUrl": "https://outside.example/image.png", "filename": "image.png"}, 400)
}
