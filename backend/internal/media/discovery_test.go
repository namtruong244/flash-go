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
			if r.Header.Get("Authorization") != "Bearer test" || r.Method != "POST" {
				t.Error("TTS request setup")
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
	for _, lang := range []string{"en", "ja"} {
		res, err := d.Audio(ctx, "hello", lang, "word")
		if err != nil {
			t.Fatal(err)
		}
		candidate := res["results"].([]map[string]any)[0]
		source := candidate["previewUrl"].(string)
		if lang == "ja" && !strings.HasPrefix(source, ttsPrefix) {
			t.Fatal(source)
		}
		if lang == "en" && (source != voice || candidate["accent"] != "uk" || candidate["ipa"] != "/hello/") {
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
