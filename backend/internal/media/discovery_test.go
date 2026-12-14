package media

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image"
	"image/png"
	"io"
	"net/http"
	"strings"
	"testing"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func reply(status int, typ string, data []byte) (*http.Response, error) {
	h := http.Header{}
	h.Set("Content-Type", typ)
	return &http.Response{StatusCode: status, Header: h, Body: io.NopCloser(bytes.NewReader(data))}, nil
}

const photo = "https://images.pexels.com/photos/123/pexels-photo-123.jpeg?auto=compress"
const voice = "https://api.dictionaryapi.dev/media/pronunciations/en/hello-uk.mp3"

func TestImagesAndCrop(t *testing.T) {
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 20, 30))); err != nil {
		t.Fatal(err)
	}
	d := Discovery{PexelsKey: "fake"}
	d.Transport = transport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host == "api.pexels.com" {
			if r.Header.Get("Authorization") != "fake" || r.URL.Query().Get("query") != "sun & moon" {
				t.Fatal(r.URL)
			}
			return reply(200, "application/json", []byte(`{"photos":[{"id":123,"photographer":"Robin","src":{"medium":"`+photo+`","large2x":"`+photo+`"}},{"id":2,"src":{"medium":"http://example.com/bad"}}],"next_page":"yes"}`))
		}
		if r.URL.String() != photo || r.Header.Get("Authorization") != "" {
			t.Fatal("incorrect request host or leaked search key")
		}
		return reply(200, "image/png", buf.Bytes())
	})
	ctx := context.Background()
	res, err := d.Images(ctx, "sun & moon", 1)
	if err != nil || res["hasMore"] != true || len(res["results"].([]map[string]any)) != 1 {
		t.Fatal(res, err)
	}
	crop := map[string]any{"x": 0.25, "y": 0.5, "width": 0.5, "height": 0.5}
	b, typ, err := d.Fetch(ctx, "image", photo, crop)
	if err != nil || typ != "image/jpeg" {
		t.Fatal(typ, err)
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(b))
	if err != nil || cfg.Width != 10 || cfg.Height != 15 {
		t.Fatal(cfg, err)
	}
	crop["x"] = 0.9
	if _, _, err = d.Fetch(ctx, "image", photo, crop); !errors.Is(err, ErrInvalid) {
		t.Error("bad crop accepted")
	}
}

func TestAllowlistAndLimits(t *testing.T) {
	calls := 0
	d := Discovery{Transport: transport(func(r *http.Request) (*http.Response, error) {
		calls++
		if calls == 1 {
			res, _ := reply(302, "text/plain", nil)
			res.Header.Set("Location", "https://example.org/media")
			return res, nil
		}
		return reply(200, "image/jpeg", make([]byte, MaxBytes+1))
	})}
	ctx := context.Background()
	for _, url := range []string{"http://images.pexels.com/photos/123/test.jpg", "https://user@images.pexels.com/photos/123/test.jpg", "https://images.pexels.com/anything", "https://images.pexels.com.example.org/photos/123/test.jpg", voice} {
		if _, _, err := d.Fetch(ctx, "image", url, nil); !errors.Is(err, ErrInvalid) {
			t.Error(url, err)
		}
	}
	if calls != 0 {
		t.Fatal("rejected source triggered network request")
	}
	for i := 1; i <= 2; i++ {
		if _, _, err := d.Fetch(ctx, "image", photo, nil); err == nil || calls != i {
			t.Fatal("redirect or excessive body accepted", calls)
		}
	}
}

func TestPronunciationAndSpeech(t *testing.T) {
	ctx := context.Background()
	audio := []byte("\xff\xfb\x90\x64")
	d := Discovery{AccountID: "test", WorkersToken: "test"}
	d.Transport = transport(func(r *http.Request) (*http.Response, error) {
		switch r.URL.Host {
		case "api.dictionaryapi.dev":
			if r.Header.Get("Authorization") != "" {
				t.Error("leaked credential")
			}
			if r.URL.String() == voice {
				return reply(200, "audio/mpeg", audio)
			}
			return reply(200, "application/json", []byte(`[{"word":"wrong","phonetics":[{"audio":"`+voice+`","text":"/wrong/"}]},{"word":"hello","phonetics":[{"audio":"`+voice+`","text":"/hello/"}]}]`))
		case "api.cloudflare.com":
			if r.Header.Get("Authorization") != "Bearer test" || r.Method != "POST" ||
				!strings.HasSuffix(r.URL.Path, "/ai/run/@cf/deepgram/aura-2-en") {
				t.Error("TTS request setup")
			}
			body, _ := io.ReadAll(r.Body)
			if string(body) != `{"container":"none","encoding":"mp3","text":"Come across this book."}` {
				t.Errorf("wrong synthesis text: %s", body)
			}
			return reply(200, "audio/mpeg", audio)
		default:
			t.Fatal("unexpected request", r.URL)
			return nil, ErrInvalid
		}
	})
	if _, err := d.Audio(ctx, "火", "ja", "word"); !errors.Is(err, ErrUnavailable) {
		t.Error("requested TTS without opt-in")
	}
	d.EnableTTS = true
	if _, err := d.Audio(ctx, "火", "ja", "word"); !errors.Is(err, ErrUnavailable) {
		t.Fatal("English-only service must not synthesize Japanese", err)
	}
	for _, scope := range []string{"word", "sentence"} {
		query := "hello"
		if scope == "sentence" {
			query = "Come across this book."
		}
		res, err := d.Audio(ctx, query, "en", scope)
		if err != nil {
			t.Fatal(err)
		}
		candidate := res["results"].([]map[string]any)[0]
		source := candidate["previewUrl"].(string)
		if scope == "sentence" && (!strings.HasPrefix(source, ttsPrefix) || candidate["label"] != query) {
			t.Fatal(candidate)
		}
		if scope == "word" && (source != voice || candidate["accent"] != "uk" || candidate["ipa"] != "/hello/") {
			t.Fatal(candidate)
		}
		b, typ, err := d.Fetch(ctx, "audio", source, nil)
		if err != nil || typ != "audio/mpeg" || !bytes.Equal(b, audio) {
			t.Fatal(err, typ)
		}
	}
	if _, _, err := d.Fetch(ctx, "audio", ttsPrefix+base64.StdEncoding.EncodeToString([]byte("bad data")), nil); !errors.Is(err, ErrInvalid) {
		t.Error("accepted non-audio")
	}
}

func TestExactDictionaryPhrasesAndNoMatch(t *testing.T) {
	ctx := context.Background()
	const clip = "https://api.dictionaryapi.dev/media/pronunciations/en/come%20across-au.mp3"
	d := Discovery{Transport: transport(func(r *http.Request) (*http.Response, error) {
		switch r.URL.String() {
		case clip:
			return reply(200, "audio/mpeg", []byte("\xff\xfb\x90\x64"))
		case "https://api.dictionaryapi.dev/api/v2/entries/en/come%20across":
			return reply(200, "application/json", []byte(`[{"word":"come","phonetics":[{"audio":"`+voice+`"}]},{"word":"come across","phonetics":[{"audio":"`+clip+`"}]}]`))
		case "https://api.dictionaryapi.dev/api/v2/entries/en/no-such-entry":
			return reply(404, "application/json", []byte(`{"title":"No Definitions Found"}`))
		default:
			t.Fatal("unexpected outbound request", r.URL)
			return nil, ErrInvalid
		}
	})}
	res, err := d.Audio(ctx, " Come   Across ", "en", "word")
	if err != nil {
		t.Fatal(err)
	}
	got := res["results"].([]map[string]any)
	if len(got) != 1 || got[0]["previewUrl"] != clip || got[0]["label"] != "Come Across" {
		t.Fatal(got)
	}
	if _, _, err := d.Fetch(ctx, "audio", clip, nil); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{
		strings.Replace(clip, "%20", "%2F", 1),
		strings.Replace(clip, "%20", "%2520", 1),
		strings.Replace(clip, "come", "..%2Fcome", 1),
		clip + "?file=other",
	} {
		if _, _, err := d.Fetch(ctx, "audio", bad, nil); !errors.Is(err, ErrInvalid) {
			t.Fatal("accepted unsafe clip URL", bad, err)
		}
	}
	miss, err := d.Audio(ctx, "no-such-entry", "en", "word")
	if err != nil || len(miss["results"].([]map[string]any)) != 0 {
		t.Fatal(miss, err)
	}
}
