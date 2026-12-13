package ai

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

type fakeTransport func(*http.Request) (*http.Response, error)

func (f fakeTransport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }
func response(status int, body string) (*http.Response, error) {
	return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body))}, nil
}

const choices = `{"suggestions":[{"text":"dives","rationale":"Use the past tense here."}],"excludedNote":"Dove is also valid."}`

func cloze() object {
	return object{"passage": "She {{c1::dived}} yesterday", "answer": "dived", "gapIndex": 1, "count": 1}
}

func TestQuotaFallback(t *testing.T) {
	input := cloze()
	input["notPartOfPrompt"] = "private-context"
	var seen []string
	c := Client{AccountID: "test", WorkersToken: "worker-token", GeminiKey: "personal-key"}
	c.Transport = fakeTransport(func(req *http.Request) (*http.Response, error) {
		seen = append(seen, req.URL.Host)
		b, err := io.ReadAll(req.Body)
		if err != nil || strings.Contains(string(b), "private-context") || strings.Contains(string(b), "personal-key") || strings.Contains(req.URL.String(), "personal-key") {
			t.Error("unexpected credential or field in prompt or URL")
		}
		if req.URL.Host == "api.cloudflare.com" {
			if req.Header.Get("Authorization") != "Bearer worker-token" || req.Header.Get("x-goog-api-key") != "" {
				t.Error("incorrect Workers AI credential")
			}
			return response(429, "")
		}
		if req.URL.Host != "generativelanguage.googleapis.com" || req.Header.Get("x-goog-api-key") != "personal-key" || req.Header.Get("Authorization") != "" {
			t.Error("incorrect Gemini credentials")
		}
		b, _ = json.Marshal(object{"candidates": []object{{"content": object{"parts": []object{{"text": choices}}}}}})
		return response(200, string(b))
	})
	out, err := c.Suggest(context.Background(), "workers_ai", "cloze-choices", input)
	if err != nil || out["providerUsed"] != "gemini_byok" || out["excludedNote"] != "Dove is also valid." || len(seen) != 2 {
		t.Fatal(out, err, seen)
	}
	input["providerOverride"] = "workers_ai"
	if _, err = c.Suggest(context.Background(), "workers_ai", "cloze-choices", input); !errors.Is(err, ErrQuota) || len(seen) != 3 {
		t.Error("explicit provider overridden", err, seen)
	}
	delete(input, "providerOverride")
	c.GeminiKey = ""
	if _, err = c.Suggest(context.Background(), "workers_ai", "cloze-choices", input); !errors.Is(err, ErrQuota) || len(seen) != 4 {
		t.Error(err, seen)
	}
}

func TestStructuredResponses(t *testing.T) {
	req, _, err := prepare("cloze-choices", cloze())
	if err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{`{}`, choices + " trailing", strings.Replace(choices, "dives", "DIVED", 1), strings.Replace(choices, "Use the past tense here.", "", 1), strings.Replace(choices, "rationale", "invalid", 1)} {
		if _, err := validate(req, bad); !errors.Is(err, ErrResponse) {
			t.Error("accepted invalid response", bad)
		}
	}
	tries := 0
	c := Client{AccountID: "test", WorkersToken: "token"}
	c.Transport = fakeTransport(func(req *http.Request) (*http.Response, error) {
		tries++
		if tries == 1 {
			return response(200, `{"success":true,"result":{"response":"not JSON"}}`)
		}
		return response(200, `{"success":true,"result":{"response":`+choices+`}}`)
	})
	out, err := c.Suggest(context.Background(), "", "cloze-choices", cloze())
	if err != nil || out["providerUsed"] != "workers_ai" || tries != 2 {
		t.Fatal(out, err, tries)
	}
	c.Transport = fakeTransport(func(req *http.Request) (*http.Response, error) {
		return response(200, `{"success":true,"result":{"response":"not JSON"}}`)
	})
	if _, err = c.Suggest(context.Background(), "", "cloze-choices", cloze()); !errors.Is(err, ErrResponse) {
		t.Error("malformed answer was accepted")
	}
}

func TestPinnedKanji(t *testing.T) {
	req, _, err := prepare("kanji-distractors", object{"word": "火", "reading": "ひ", "meaning": "fire", "count": 2, "pinnedKanji": []string{"水"}})
	if err != nil {
		t.Fatal(err)
	}
	raw := `{"targets":[{"kanji":"火","reading":"ひ","gloss":"fire"}],"suggestions":[{"kanji":"水","gloss":"water","similarityType":"meaning","targetIndex":0},{"kanji":"人","gloss":"person","similarityType":"shape","targetIndex":0,"pinned":true}]}`
	out, err := validate(req, raw)
	if err != nil {
		t.Fatal(err)
	}
	suggestions := out["suggestions"].([]suggestion)
	if !suggestions[0].Pinned || suggestions[1].Pinned {
		t.Error("model, not learner, set pinning")
	}
	for _, bad := range []string{strings.ReplaceAll(raw, "水", "木"), strings.ReplaceAll(raw, "人", "水"), strings.ReplaceAll(raw, "人", "火"), strings.ReplaceAll(raw, "人", "山道"), strings.ReplaceAll(raw, `"targetIndex":0`, `"targetIndex":1`)} {
		if _, err := validate(req, bad); !errors.Is(err, ErrResponse) {
			t.Error("invalid tile assignment", bad)
		}
	}
	if _, _, err := prepare("kanji-distractors", object{"word": "火", "pinnedKanji": []string{"火"}}); !errors.Is(err, ErrInvalid) {
		t.Error("target accepted as distractor")
	}
}
