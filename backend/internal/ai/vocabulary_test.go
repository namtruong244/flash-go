package ai

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
)

func TestVocabulary(t *testing.T) {
	const sense = `{"meaning":"tình cờ bắt gặp","example":"Did you come across it?","ipa":"/kʌm əˈkrɔs/"}`
	const valid = `{"suggestions":[` + sense + `]}`
	calls := 0
	status, fixture := 200, valid
	c := Client{GeminiKey: "fixture", Transport: fakeTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		data, _ := json.Marshal(object{"candidates": []object{{"content": object{"parts": []object{{"text": fixture}}}}}})
		return response(status, string(data))
	})}
	for _, invalid := range []VocabularyInput{
		{Word: "  "}, {Word: strings.Repeat("ã", 161)}, {Word: "bat", Context: strings.Repeat("x", 501)},
	} {
		if _, err := c.Vocabulary(t.Context(), invalid); !errors.Is(err, ErrInvalid) || calls != 0 {
			t.Fatal("sent invalid request", invalid, err, calls)
		}
	}
	input := VocabularyInput{Word: " come    across "}
	out, err := c.Vocabulary(t.Context(), input)
	if err != nil || len(out) != 1 || out[0].Meaning != "tình cờ bắt gặp" || out[0].IPA != "/kʌm əˈkrɔs/" {
		t.Fatal(out, err)
	}
	for _, bad := range []string{
		`{}`, `{"suggestions":null}`, valid + " extra", `{"suggestions":[` + sense + "," + sense + `]}`,
		strings.Replace(valid, "come across", "come", 1),
		strings.Replace(valid, "come across", "become across", 1),
		strings.Replace(valid, "Did", "[sound:other.mp3] Did", 1),
		strings.Replace(valid, "Did", "<img src=x>Did", 1),
		strings.Replace(valid, "ipa", "other", 1),
	} {
		fixture = bad
		if _, err := c.Vocabulary(t.Context(), input); !errors.Is(err, ErrResponse) {
			t.Fatalf("accepted bad suggestion %s: %v", bad, err)
		}
	}
	fixture = `{"suggestions":[]}`
	if out, err = c.Vocabulary(t.Context(), input); err != nil || out == nil || len(out) != 0 {
		t.Fatal(out, err)
	}
	status = 429
	before := calls
	if _, err = c.Vocabulary(t.Context(), input); !errors.Is(err, ErrQuota) || calls != before+1 {
		t.Fatal("quota should not trigger retries", err, calls)
	}
}
