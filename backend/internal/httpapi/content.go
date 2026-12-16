package httpapi

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/namtruong244/flash-go/backend/internal/ai"
	"github.com/namtruong244/flash-go/backend/internal/crypto"
	"github.com/namtruong244/flash-go/backend/internal/csvio"
	"github.com/namtruong244/flash-go/backend/internal/media"
	"github.com/namtruong244/flash-go/backend/internal/store/r2"
)

func csvPreview(c *call) (*csvio.Result, error) {
	seed(c)
	d := c.s.get("deck", str(c.in, "deckId"))
	nt := c.s.get("noteType", str(c.in, "noteTypeId"))
	if !active(d) || nt == nil {
		return nil, bad("Select an active deck and note type.")
	}
	mapping := map[string]string{}
	for k, v := range obj(c.in["columnMapping"]) {
		s, ok := v.(string)
		if !ok {
			return nil, bad("Invalid column mapping.")
		}
		mapping[k] = s
	}
	fs := []csvio.Field{}
	for _, f := range rows(nt["fields"]) {
		fs = append(fs, csvio.Field{FieldID: str(f, "fieldId"), Name: str(f, "name"), Type: str(f, "type"), Required: flag(f, "required")})
	}
	existing := []string{}
	for _, n := range c.s.all("note") {
		if str(n, "deckId") == str(d, "deckId") && str(n, "status") == "active" {
			a, _ := primaryTexts(n, c.s.get("noteType", str(n, "noteTypeId")))
			existing = append(existing, a)
		}
	}
	v, e := csvio.Preview(str(c.in, "content"), str(c.in, "delimiter"), mapping, fs, existing)
	if e != nil {
		return nil, bad(e.Error())
	}
	return v, nil
}
func fileName(s string) string {
	s = strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return '-'
	}, s)
	s = strings.Trim(s, "-")
	if s == "" {
		return "flash-go"
	}
	return s[:min(len(s), 100)]
}
func makeCSV(c *call, did string) ([]byte, map[string]bool, error) {
	notes := []M{}
	keys := []string{}
	seen := map[string]bool{}
	mediaIDs := map[string]bool{}
	for _, n := range c.s.all("note") {
		if str(n, "deckId") != did || str(n, "status") != "active" {
			continue
		}
		notes = append(notes, n)
		nt := c.s.get("noteType", str(n, "noteTypeId"))
		for _, f := range rows(nt["fields"]) {
			name := str(f, "name")
			if !seen[name] {
				seen[name] = true
				keys = append(keys, name)
			}
		}
	}
	if len(keys) == 0 {
		keys = []string{"Front", "Back"}
	}
	data := [][]string{}
	for _, n := range notes {
		nvals := map[string]string{}
		nt := c.s.get("noteType", str(n, "noteTypeId"))
		vv := obj(n["fields"])
		for _, f := range rows(nt["fields"]) {
			fieldID := str(f, "fieldId")
			v := vv[fieldID]
			if enum(str(f, "type"), "image", "audio") {
				if mid, ok := v.(string); ok && mid != "" {
					if m := c.s.get("media", mid); m != nil && flag(m, "complete") {
						mediaIDs[mid] = true
						nvals[str(f, "name")] = "media/" + mid + "." + media.Ext(str(m, "mimeType"))
					}
				}
			} else if v != nil {
				if x, ok := v.(string); ok {
					nvals[str(f, "name")] = x
				} else {
					b, _ := json.Marshal(v)
					nvals[str(f, "name")] = string(b)
				}
			}
		}
		row := []string{}
		for _, k := range keys {
			row = append(row, nvals[k])
		}
		row = append(row, strings.Join(stringsOf(n["tags"]), " "))
		data = append(data, row)
	}
	var buf bytes.Buffer
	err := csvio.WriteCSV(&buf, append(keys, "Tags"), data)
	return buf.Bytes(), mediaIDs, err
}
func blobEntry(name string, b []byte) csvio.File {
	return csvio.File{Name: name, Write: func(w io.Writer) error { _, e := w.Write(b); return e }}
}

// MediaStore abstracts ownership-scoped storage from the HTTP adapter.
// Production uses the configured R2 adapter; contract tests provide a double.
type MediaStore interface {
	Presign(context.Context, string, string, string, int64) (r2.Upload, error)
	Complete(context.Context, string, string, string, int64) error
	Put(context.Context, string, string, string, []byte) (string, string, error)
	Get(context.Context, string, string) ([]byte, error)
	Export(context.Context, string, string, io.Reader) (string, time.Time, error)
}

// WithMediaStore returns an independent server configuration. It does not change
// authentication, metadata validation, credentials or the original instance.
func (s *Server) WithMediaStore(store MediaStore) *Server {
	next := *s
	if store != nil {
		next.media = func() (MediaStore, error) { return store, nil }
	}
	return &next
}
func r2FromEnv() (MediaStore, error) {
	v, e := r2.New(os.Getenv("R2_ACCOUNT_ID"), os.Getenv("R2_ACCESS_KEY_ID"), os.Getenv("R2_SECRET_ACCESS_KEY"), os.Getenv("R2_BUCKET"), os.Getenv("MEDIA_BASE_URL"))
	if e != nil {
		return nil, e
	}
	return v, nil
}

type limitedBuffer struct {
	b         *bytes.Buffer
	remaining int
}

func (w *limitedBuffer) Write(p []byte) (int, error) {
	if len(p) > w.remaining {
		return 0, errors.New("backup exceeds local size cap")
	}
	n, e := w.b.Write(p)
	w.remaining -= n
	return n, e
}
func makeExport(c *call, all bool) (any, error) {
	var entries []csvio.File
	kind := "text/csv"
	name := "flash-go-account.zip"
	var data []byte
	client, r2Err := c.media()
	include := all || flag(c.in, "includeMedia")
	assets := map[string]bool{}
	if all {
		copyState := map[string][]M{}
		for _, kind := range []string{"deck", "note", "noteType", "card", "preset", "media", "review", "daily"} {
			copyState[kind] = c.s.all(kind)
		}
		copyState["profile"] = []M{publicProfile(profile(c))}
		b, e := json.MarshalIndent(copyState, "", "  ")
		if e != nil {
			return nil, e
		}
		entries = append(entries, blobEntry("account.json", b))
		for _, m := range c.s.all("media") {
			if flag(m, "complete") {
				assets[str(m, "mediaId")] = true
			}
		}
	} else {
		d := deckByRoute(c)
		if d == nil || str(d, "status") == "trashed" {
			return nil, missing("Deck")
		}
		if str(c.in, "format") != "csv_utf8" {
			return nil, bad("Unsupported export format.")
		}
		name = fileName(str(d, "name")) + ".csv"
		b, m, e := makeCSV(c, str(d, "deckId"))
		if e != nil {
			return nil, e
		}
		data = b
		assets = m
		if include {
			entries = append(entries, blobEntry(name, b))
			name = fileName(str(d, "name")) + ".zip"
		}
	}
	if include {
		kind = "application/zip"

		keys := []string{}
		for k := range assets {
			keys = append(keys, k)
		}
		slices.Sort(keys)
		for _, k := range keys {
			m := c.s.get("media", k)
			if b := starterAsset(m); len(b) > 0 {
				entries = append(entries, blobEntry("media/"+k+"."+media.Ext(str(m, "mimeType")), b))
				continue
			}
			if r2Err != nil {
				return nil, unavailable("Media storage is not configured.")
			}
			mid := k
			entries = append(entries, csvio.File{Name: "media/" + mid + "." + media.Ext(str(m, "mimeType")), Write: func(w io.Writer) error {
				b, e := client.Get(c.r.Context(), c.identity.UserID, str(m, "objectKey"))
				if e != nil {
					return e
				}
				_, e = w.Write(b)
				return e
			}})
		}
		if client != nil {
			pr, pw := io.Pipe()
			go func() { _ = pw.CloseWithError(csvio.WriteZIP(pw, entries)) }()
			u, t, e := client.Export(c.r.Context(), c.identity.UserID, name, pr)
			_ = pr.CloseWithError(e)
			if e != nil {
				return nil, unavailable("Unable to prepare download.")
			}
			return M{"downloadUrl": u, "filename": name, "expiresAt": stamp(t)}, nil
		}
		var b bytes.Buffer
		if e := csvio.WriteZIP(&limitedBuffer{&b, 8 << 20}, entries); e != nil {
			return nil, unavailable("The local backup exceeds the download size limit.")
		}
		data = b.Bytes()
	}
	expires := c.now.Add(5 * time.Minute)
	if client != nil {
		u, t, e := client.Export(c.r.Context(), c.identity.UserID, name, bytes.NewReader(data))
		if e != nil {
			return nil, unavailable("Unable to prepare download.")
		}
		return M{"downloadUrl": u, "filename": name, "expiresAt": stamp(t)}, nil
	}
	if !c.dev || len(data) > 8<<20 {
		return nil, unavailable("Private export storage is not configured.")
	}
	return M{"downloadUrl": "data:" + kind + ";base64," + base64.StdEncoding.EncodeToString(data), "filename": name, "expiresAt": stamp(expires)}, nil
}
func presign(c *call) (any, error) {
	typ, mime, name := str(c.in, "kind"), str(c.in, "mimeType"), str(c.in, "filename")
	n := num(c.in, "sizeBytes")
	size := int64(n)
	if n != float64(size) || !enum(str(c.in, "source"), "upload", "mic_record") {
		return nil, bad("Invalid upload size or source.")
	}
	if e := media.Validate(typ, mime, name, size); e != nil {
		return nil, bad("Unsupported media type, filename, or size.")
	}
	client, e := c.media()
	if e != nil {
		return nil, unavailable("Media storage is not configured.")
	}
	k := id()
	u, e := client.Presign(c.r.Context(), c.identity.UserID, k, mime, size)
	if e != nil {
		if c.demo != nil {
			return nil, unavailable("Local demo storage is full. Restart the demo to reset sample uploads.")
		}
		return nil, unavailable("Unable to authorize upload.")
	}
	m := M{"mediaId": k, "kind": typ, "mimeType": mime, "filename": name, "sizeBytes": size, "publicUrl": u.PublicURL, "objectKey": u.Key, "source": c.in["source"], "createdAt": stamp(c.now), "expiresAt": stamp(u.ExpiresAt), "ttl": u.ExpiresAt.AddDate(0, 0, 1).Unix(), "complete": false}
	c.s.set("media", k, m)
	return M{"mediaId": k, "uploadUrl": u.UploadURL, "publicUrl": u.PublicURL, "expiresAt": m["expiresAt"]}, nil
}
func visibleMedia(m M) M { v := cp(m); delete(v, "objectKey"); delete(v, "ttl"); return v }
func mediaComplete(c *call) (any, error) {
	k := param(c.r, "mediaId")
	m := c.s.get("media", k)
	if m == nil {
		return nil, missing("Media")
	}
	if flag(m, "gc") {
		return nil, missing("Media")
	}
	if flag(m, "complete") {
		return visibleMedia(m), nil
	}
	if !when(m, "expiresAt").After(c.now) {
		return nil, conflict("That upload expired.")
	}
	if e := media.ValidateMeta(str(m, "kind"), obj(c.in["audioMeta"]), obj(c.in["cropMeta"])); e != nil {
		return nil, bad("Invalid media metadata.")
	}
	cl, e := c.media()
	if e != nil {
		return nil, unavailable("Media storage is not configured.")
	}
	if e = cl.Complete(c.r.Context(), c.identity.UserID, k, str(m, "mimeType"), int64(num(m, "sizeBytes"))); e != nil {
		return nil, bad("The upload is missing or does not match authorized size and type.")
	}
	for _, k := range []string{"cropMeta", "audioMeta"} {
		m[k] = c.in[k]
	}
	m["complete"] = true
	delete(m, "ttl")
	return visibleMedia(m), nil
}
func discovery() media.Discovery {
	return media.Discovery{PexelsKey: os.Getenv("PEXELS_API_KEY"), AccountID: os.Getenv("R2_ACCOUNT_ID"), WorkersToken: os.Getenv("WORKERS_AI_TOKEN"), EnableTTS: os.Getenv("TTS_ENABLED") == "true"}
}
func mediaSearch(c *call, kind string) (any, error) {
	q := c.r.URL.Query()
	var d media.Discovery
	if c.demo != nil {
		if kind != "audio" || !c.demo.liveDictionary {
			return c.demo.search(kind, q), nil
		}
		// Demo live mode only uses the public dictionary, never account credentials.
	} else {
		d = discovery()
	}
	var out M
	var e error
	if kind == "image" {
		p, _ := strconv.Atoi(q.Get("page"))
		out, e = d.Images(c.r.Context(), q.Get("q"), max(1, p))
	} else {
		out, e = d.Audio(c.r.Context(), q.Get("q"), q.Get("lang"), q.Get("scope"))
	}
	if errors.Is(e, media.ErrInvalid) {
		return nil, bad("Invalid media search.")
	}
	if e != nil {
		return nil, unavailable("The media provider is not available.")
	}
	return out, nil
}
func mediaImport(c *call, kind string) (any, error) {
	cl, e := c.media()
	if e != nil {
		return nil, unavailable("Media storage is not configured.")
	}
	var d media.Discovery
	if c.demo == nil {
		d = discovery()
	}
	audioMeta := M{}
	if kind == "audio" {
		for _, k := range []string{"accent", "ipa"} {
			if v, ok := c.in[k]; ok {
				audioMeta[k] = v
			}
		}
	}
	if e := media.ValidateMeta(kind, audioMeta, obj(c.in["cropMeta"])); e != nil {
		return nil, bad("Invalid media metadata.")
	}
	input := str(c.in, "sourceUrl")
	var b []byte
	var mime string
	if c.demo != nil {
		if kind == "image" && input == c.demo.imageURL() {
			b, mime = starterImage, "image/jpeg"
			if rect := obj(c.in["cropMeta"]); len(rect) > 0 {
				b, e = media.CropImage(b, rect)
				mime = "image/jpeg"
			}
		} else if kind == "audio" && input == c.demo.audioURL() && !c.demo.liveDictionary {
			b, mime = demoTone(), "audio/wav"
		} else if kind == "audio" && c.demo.liveDictionary {
			b, mime, e = d.Fetch(c.r.Context(), kind, input, nil)
		} else {
			return nil, bad("Select a built-in demo media result.")
		}
	} else {
		b, mime, e = d.Fetch(c.r.Context(), kind, input, obj(c.in["cropMeta"]))
	}
	if errors.Is(e, media.ErrInvalid) {
		return nil, bad("Unsupported media source.")
	}
	if e != nil {
		return nil, unavailable("Unable to fetch media.")
	}
	k := id()
	name := str(c.in, "filename")
	if c.demo != nil && name != "" {
		name = strings.TrimSuffix(name, filepath.Ext(name)) + "." + media.Ext(mime)
	}
	if e = media.Validate(kind, mime, name, int64(len(b))); e != nil {
		return nil, bad("Unsupported filename or media.")
	}
	key, u, e := cl.Put(c.r.Context(), c.identity.UserID, k, mime, b)
	if e != nil {
		return nil, unavailable("Unable to save media.")
	}
	source := "stock_search"
	if kind == "audio" {
		source = "dictionary"
	}
	if strings.HasPrefix(input, "data:audio/mpeg;base64,") {
		source = "tts"
	}
	m := M{"mediaId": k, "kind": kind, "mimeType": mime, "filename": name, "sizeBytes": len(b), "objectKey": key, "publicUrl": u, "complete": true, "source": source, "createdAt": stamp(c.now)}
	if kind == "image" {
		m["cropMeta"] = c.in["cropMeta"]
	} else {
		m["audioMeta"] = audioMeta
	}
	c.s.set("media", k, m)
	return visibleMedia(m), nil
}
func (s *Server) suggest(c *call, task string) (any, error) {
	if c.demo != nil {
		return demoSuggestions(c, task)
	}
	p := profile(c)
	provider := str(c.in, "providerOverride")
	if provider == "" {
		provider = str(p, "aiProvider")
	}
	if !enum(provider, "workers_ai", "gemini_byok") {
		return nil, bad("Unknown AI provider.")
	}
	cl := ai.Client{AccountID: os.Getenv("R2_ACCOUNT_ID"), WorkersToken: os.Getenv("WORKERS_AI_TOKEN"), WorkersModel: os.Getenv("WORKERS_AI_MODEL"), GeminiModel: os.Getenv("GEMINI_MODEL")}
	cipher := str(p, "encryptedGeminiKey")
	if provider == "gemini_byok" && cipher == "" {
		return nil, unavailable("Add your Gemini API key in settings.")
	}
	if cipher != "" && (provider == "gemini_byok" || str(c.in, "providerOverride") == "") {
		k, e := crypto.Decrypt(s.key, c.identity.UserID, cipher)
		if e != nil && provider == "gemini_byok" {
			return nil, unavailable("Gemini API key could not be read.")
		}
		if e == nil {
			cl.GeminiKey = k
		}
	}
	m, e := cl.Suggest(c.r.Context(), provider, task, c.in)
	if errors.Is(e, ai.ErrInvalid) {
		return nil, bad("Invalid request for AI suggestions.")
	}
	if errors.Is(e, ai.ErrQuota) {
		return nil, problem{"ai_quota", 429, "The provider has reached its quota. Try another provider or wait."}
	}
	if e != nil {
		return nil, unavailable("The AI provider could not return suggestions.")
	}
	return m, nil
}
func (s *Server) imagePrompt(c *call) (any, error) {
	if len(c.in) < 2 || len(c.in) > 3 {
		return nil, bad("Provide the word plus its meaning or an example.")
	}
	for k, v := range c.in {
		if _, ok := v.(string); !ok || !enum(k, "word", "meaning", "example") {
			return nil, bad("Provide the word plus its meaning or an example.")
		}
	}
	input, err := (ai.ImagePromptInput{Word: str(c.in, "word"), Meaning: str(c.in, "meaning"), Example: str(c.in, "example")}).Normalize()
	if err != nil {
		return nil, bad("Provide the word plus its meaning or an example, within the field limits.")
	}
	if c.demo != nil {
		context := input.Meaning
		if context == "" {
			context = input.Example
		}
		return M{"scene": "Illustrate “" + input.Word + "” using this context: " + context, "providerUsed": "demo"}, nil
	}
	client, err := s.geminiClient(c)
	if err != nil {
		return nil, err
	}
	scene, err := client.ImageScene(c.r.Context(), input)
	if errors.Is(err, ai.ErrQuota) {
		return nil, problem{"ai_quota", 429, "Gemini quota reached. Use the local prompt or try again later."}
	}
	if err != nil {
		return nil, unavailable("Gemini could not draft the prompt. You can still use the local prompt.")
	}
	return M{"scene": scene, "providerUsed": "gemini_byok"}, nil
}
func (s *Server) geminiClient(c *call) (ai.Client, error) {
	cipher := str(profile(c), "encryptedGeminiKey")
	if cipher == "" {
		return ai.Client{}, unavailable("Add your Gemini API key in settings or continue manually.")
	}
	key, err := crypto.Decrypt(s.key, c.identity.UserID, cipher)
	if err != nil {
		return ai.Client{}, unavailable("Gemini API key could not be read.")
	}
	return ai.Client{GeminiKey: key, GeminiModel: os.Getenv("GEMINI_MODEL")}, nil
}

func (s *Server) ankiVocabulary(c *call) (any, error) {
	for k, v := range c.in {
		if _, ok := v.(string); !ok || !enum(k, "word", "context") {
			return nil, bad("Only a word or phrase and optional context are accepted.")
		}
	}
	input, err := (ai.VocabularyInput{Word: str(c.in, "word"), Context: str(c.in, "context")}).Normalize()
	if err != nil {
		return nil, bad("Provide a word or phrase up to 160 characters and optional context up to 500 characters.")
	}
	if c.demo != nil {
		return M{"demo": true, "suggestions": demoVocabulary(input.Word)}, nil
	}
	client, err := s.geminiClient(c)
	if err != nil {
		return nil, err
	}
	suggestions, err := client.Vocabulary(c.r.Context(), input)
	if errors.Is(err, ai.ErrQuota) {
		return nil, problem{"ai_quota", 429, "Gemini quota reached. Enter the fields manually or try again later."}
	}
	if err != nil {
		return nil, unavailable("Gemini could not return valid suggestions. You can still enter the fields manually.")
	}
	return M{"suggestions": suggestions}, nil
}

func (s *Server) contentRoutes(r chi.Router) {
	r.Post("/ai/anki-vocabulary", s.handle(200, s.ankiVocabulary))
	r.Post("/imports/preview", s.handle(200, func(c *call) (any, error) { return csvPreview(c) }))
	r.Post("/imports/commit", s.handle(201, s.commitImport))
	r.Post("/decks/{deckId}/export", s.handle(200, func(c *call) (any, error) { return makeExport(c, false) }))
	r.Post("/account/backup", s.handle(200, func(c *call) (any, error) { return makeExport(c, true) }))
	r.Post("/media/presign", s.handle(200, presign))
	r.Post("/media/{mediaId}/complete", s.handle(200, mediaComplete))
	r.Get("/media/search/images", s.handle(200, func(c *call) (any, error) { return mediaSearch(c, "image") }))
	r.Get("/media/search/audio", s.handle(200, func(c *call) (any, error) { return mediaSearch(c, "audio") }))
	r.Post("/media/search/images/import", s.handle(201, func(c *call) (any, error) { return mediaImport(c, "image") }))
	r.Post("/media/search/audio/import", s.handle(201, func(c *call) (any, error) { return mediaImport(c, "audio") }))
	r.Post("/ai/kanji-distractors", s.handle(200, func(c *call) (any, error) { return s.suggest(c, "kanji-distractors") }))
	r.Post("/ai/image-prompt", s.handle(200, s.imagePrompt))
	r.Post("/ai/cloze-choices", s.handle(200, func(c *call) (any, error) { return s.suggest(c, "cloze-choices") }))
}
