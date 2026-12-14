package media

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/draw"
	"image/jpeg"
	"io"
	"math"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

var (
	ErrInvalid        = errors.New("invalid search, source or crop")
	errDictionaryMiss = errors.New("no dictionary entry")
	ErrUnavailable    = errors.New("media provider unavailable; upload a file instead")
	photoPath         = regexp.MustCompile(`^/photos/[0-9]+/[A-Za-z0-9_-]+\.(jpg|jpeg|png)$`)
	pronunciationPath = regexp.MustCompile(`^/media/pronunciations/en/[A-Za-z0-9_'-]+( [A-Za-z0-9_'-]+)*\.mp3$`)
	dictionaryPath    = regexp.MustCompile(`^/dictionary/static/sounds/([a-z0-9_-]+/)*[a-zA-Z0-9_-]+\.mp3$`)
	cfAccount         = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)
)

type Discovery struct {
	PexelsKey    string `json:"-"`
	AccountID    string `json:"-"`
	WorkersToken string `json:"-"`
	EnableTTS    bool
	Transport    http.RoundTripper
}

func (d Discovery) request(ctx context.Context, endpoint, method, token, body string, limit int64) ([]byte, string, error) {
	req, err := http.NewRequestWithContext(ctx, method, endpoint, strings.NewReader(body))
	if err != nil {
		return nil, "", ErrInvalid
	}
	if token != "" {
		req.Header.Set("Authorization", token)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	// Search API keys and imports never follow redirects. The fetch path
	// only accepts explicitly supported media hosts, protocols and paths.
	client := http.Client{Transport: d.Transport, Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return nil, "", ErrUnavailable
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound && req.URL.Host == "api.dictionaryapi.dev" &&
		strings.HasPrefix(req.URL.Path, "/api/v2/entries/en/") {
		return nil, "", errDictionaryMiss
	}
	if res.StatusCode != http.StatusOK || res.ContentLength > limit {
		return nil, "", ErrUnavailable
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil || int64(len(b)) > limit {
		return nil, "", ErrUnavailable
	}
	typ, _, _ := mime.ParseMediaType(res.Header.Get("Content-Type"))
	return b, typ, nil
}

func allowed(kind, raw string) bool {
	if len(raw) > 2048 {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Fragment != "" || u.RawPath != "" {
		return false
	}
	switch kind {
	case "image":
		return u.Host == "images.pexels.com" && photoPath.MatchString(u.Path)
	case "audio":
		return (u.Host == "api.dictionaryapi.dev" && u.RawQuery == "" && pronunciationPath.MatchString(u.Path)) ||
			(u.Host == "ssl.gstatic.com" && dictionaryPath.MatchString(u.Path))
	}
	return false
}

func (d Discovery) Images(ctx context.Context, q string, page int) (map[string]any, error) {
	q = strings.TrimSpace(q)
	if q == "" || utf8.RuneCountInString(q) > 160 || page < 1 || page > 10000 {
		return nil, ErrInvalid
	}
	if d.PexelsKey == "" {
		return nil, ErrUnavailable
	}
	endpoint := "https://api.pexels.com/v1/search?per_page=12&page=" + strconv.Itoa(page) + "&query=" + url.QueryEscape(q)
	data, _, err := d.request(ctx, endpoint, "GET", d.PexelsKey, "", 1<<20)
	if err != nil {
		return nil, err
	}
	var res struct {
		Photos []struct {
			ID           int64
			Src          struct{ Medium, Large, Large2X, Original string }
			Photographer string
			URL          string
		}
		Next string `json:"next_page"`
	}
	if json.Unmarshal(data, &res) != nil {
		return nil, ErrUnavailable
	}
	results := []map[string]any{}
	for _, photo := range res.Photos {
		if !allowed("image", photo.Src.Medium) {
			continue
		}
		for _, candidate := range []string{photo.Src.Large2X, photo.Src.Large, photo.Src.Original} {
			if !allowed("image", candidate) {
				continue
			}
			p := map[string]any{"externalId": strconv.FormatInt(photo.ID, 10), "thumbUrl": photo.Src.Medium, "fullUrl": candidate, "photographer": photo.Photographer, "sourceName": "Pexels"}
			if strings.HasPrefix(photo.URL, "https://www.pexels.com/photo/") {
				p["sourceUrl"] = photo.URL
			}
			results = append(results, p)
			break
		}
	}
	return map[string]any{"results": results, "hasMore": res.Next != ""}, nil
}

const ttsPrefix = "data:audio/mpeg;base64,"

func (d Discovery) Audio(ctx context.Context, q, lang, scope string) (map[string]any, error) {
	q = strings.Join(strings.Fields(q), " ")
	if lang == "" {
		lang = "en"
	}
	if scope == "" {
		scope = "word"
	}
	if q == "" || utf8.RuneCountInString(q) > 300 || !(lang == "en" || lang == "ja") || !(scope == "word" || scope == "sentence") {
		return nil, ErrInvalid
	}
	results := []map[string]any{}
	dictionaryAnswered := false
	if lang == "en" && scope == "word" {
		if strings.ContainsAny(q, "/\\") || q == "." || q == ".." {
			return nil, ErrInvalid
		}
		endpoint := "https://api.dictionaryapi.dev/api/v2/entries/en/" + url.PathEscape(strings.ToLower(q))
		data, _, err := d.request(ctx, endpoint, "GET", "", "", 1<<20)
		dictionaryAnswered = errors.Is(err, errDictionaryMiss)
		var entries []struct {
			Word      string
			Phonetic  string
			Phonetics []struct {
				Text, Audio string
				SourceURL   string `json:"sourceUrl"`
				License     struct{ Name, URL string }
			}
		}
		if err == nil && json.Unmarshal(data, &entries) == nil {
			dictionaryAnswered = true
			used := map[string]bool{}
			for _, entry := range entries {
				if !strings.EqualFold(strings.TrimSpace(entry.Word), q) {
					continue
				}
				for _, phonetic := range entry.Phonetics {
					raw := phonetic.Audio
					if strings.HasPrefix(raw, "//") {
						raw = "https:" + raw
					}
					if !allowed("audio", raw) || used[raw] {
						continue
					}
					used[raw] = true
					accent := "other"
					switch {
					case strings.Contains(raw, "-us.") || strings.Contains(raw, "_us_"):
						accent = "us"
					case strings.Contains(raw, "-uk.") || strings.Contains(raw, "_gb_"):
						accent = "uk"
					}
					ipa := phonetic.Text
					if ipa == "" {
						ipa = entry.Phonetic
					}
					p := map[string]any{"candidateId": fmt.Sprintf("dictionary-%d", len(results)+1), "label": q, "ipa": ipa, "accent": accent, "durationMs": 0, "previewUrl": raw, "source": "dictionary", "licenseName": phonetic.License.Name}
					if strings.HasPrefix(phonetic.SourceURL, "https://commons.wikimedia.org/") {
						p["sourceUrl"] = phonetic.SourceURL
					}
					if strings.HasPrefix(phonetic.License.URL, "https://creativecommons.org/") {
						p["licenseUrl"] = phonetic.License.URL
					}
					results = append(results, p)
				}
			}
		}
	}
	if len(results) == 0 {
		if lang != "en" || !d.EnableTTS || d.WorkersToken == "" || !cfAccount.MatchString(d.AccountID) {
			if dictionaryAnswered {
				return map[string]any{"results": results}, nil
			}
			return nil, ErrUnavailable
		}
		body, _ := json.Marshal(map[string]string{"text": q, "encoding": "mp3", "container": "none"})
		endpoint := "https://api.cloudflare.com/client/v4/accounts/" + d.AccountID + "/ai/run/@cf/deepgram/aura-2-en"
		b, typ, err := d.request(ctx, endpoint, "POST", "Bearer "+d.WorkersToken, string(body), MaxBytes)
		if err != nil || typ != "audio/mpeg" || Check(b, typ) != nil {
			return nil, ErrUnavailable
		}
		results = append(results, map[string]any{"candidateId": "tts-" + lang, "label": q, "ipa": "", "accent": "us", "durationMs": 0, "previewUrl": ttsPrefix + base64.StdEncoding.EncodeToString(b), "source": "tts"})
	}
	return map[string]any{"results": results}, nil
}

// Fetch never issues a request to a client-supplied host outside the exact
// CDN allowlist. Short synthesized previews are decoded locally, not fetched.
func (d Discovery) Fetch(ctx context.Context, kind, sourceURL string, cropMeta map[string]any) ([]byte, string, error) {
	if kind == "audio" && d.EnableTTS && strings.HasPrefix(sourceURL, ttsPrefix) {
		encoded := strings.TrimPrefix(sourceURL, ttsPrefix)
		if len(encoded) > base64.StdEncoding.EncodedLen(MaxBytes) {
			return nil, "", ErrInvalid
		}
		b, err := base64.StdEncoding.Strict().DecodeString(encoded)
		if err != nil || Check(b, "audio/mpeg") != nil {
			return nil, "", ErrInvalid
		}
		return b, "audio/mpeg", nil
	}
	if !allowed(kind, sourceURL) {
		return nil, "", ErrInvalid
	}
	b, typ, err := d.request(ctx, sourceURL, "GET", "", "", MaxBytes)
	if err != nil {
		return nil, "", err
	}
	if !strings.HasPrefix(typ, kind+"/") || Check(b, typ) != nil {
		return nil, "", ErrInvalid
	}
	if kind == "image" && len(cropMeta) > 0 {
		b, err = CropImage(b, cropMeta)
		if err != nil {
			return nil, "", err
		}
		typ = "image/jpeg"
	}
	return b, typ, nil
}

// CropImage applies the normalized crop and encodes a bounded JPEG.
func CropImage(b []byte, meta map[string]any) ([]byte, error) {
	box, err := cropBox(meta)
	if err != nil {
		return nil, err
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(b))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 12_000_000/cfg.Height {
		return nil, ErrInvalid
	}
	src, _, err := image.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, ErrInvalid
	}
	w, h := float64(cfg.Width), float64(cfg.Height)
	region := image.Rect(int(box.X*w), int(box.Y*h), int(math.Ceil((box.X+box.Width)*w)), int(math.Ceil((box.Y+box.Height)*h))).Intersect(src.Bounds())
	if region.Empty() {
		return nil, ErrInvalid
	}
	dst := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
	draw.Draw(dst, dst.Bounds(), src, region.Min, draw.Src)
	var out bytes.Buffer
	if jpeg.Encode(&out, dst, &jpeg.Options{Quality: 87}) != nil || out.Len() > MaxBytes {
		return nil, ErrInvalid
	}
	return out.Bytes(), nil
}
