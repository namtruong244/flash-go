package httpapi

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/namtruong244/flash-go/backend/internal/ai"
	"github.com/namtruong244/flash-go/backend/internal/auth"
	"github.com/namtruong244/flash-go/backend/internal/media"
	"github.com/namtruong244/flash-go/backend/internal/store"
	"github.com/namtruong244/flash-go/backend/internal/store/r2"
)

const demoOrigin = "http://127.0.0.1:5173"
const demoAssetLimit = 32 << 20

type demoAsset struct {
	user, mime string
	size       int64
	data       []byte
	complete   bool
}
type demoStore struct {
	mu             sync.Mutex
	objects        map[string]*demoAsset
	origin         string
	browserKey     string
	liveDictionary bool
}

func demoFromEnv(ctx context.Context, lambda bool) (*Server, error) {
	// This early branch does not load SSM, Cognito, R2, or any cloud adapter.
	// Never seed an existing disk or DynamoDB database.
	if lambda || os.Getenv("AWS_LAMBDA_FUNCTION_NAME") != "" || os.Getenv("FLASH_GO_DEV_AUTH") != "1" || os.Getenv("DYNAMODB_TABLE") != "" || os.Getenv("DYNAMODB_ENDPOINT") != "" || os.Getenv("FLASH_GO_LOCAL_DATA") != "" {
		return nil, errors.New("demo requires explicit local dev auth and isolated in-memory storage")
	}
	if addr := os.Getenv("LISTEN_ADDR"); addr != "" {
		host, _, e := net.SplitHostPort(addr)
		ip := net.ParseIP(host)
		if e != nil || ip == nil || !ip.IsLoopback() {
			return nil, errors.New("demo server must bind to a loopback IP")
		}
	}
	v, e := auth.New(auth.Config{DevAuth: true})
	if e != nil {
		return nil, e
	}
	repo := store.NewMemory()
	key := make([]byte, 32)
	if _, e = rand.Read(key); e != nil {
		return nil, e
	}
	s := New(repo, v, true, "", key)
	origin := os.Getenv("FLASH_GO_DEMO_ORIGIN")
	if origin == "" {
		origin = demoOrigin
	}
	u, e := url.Parse(origin)
	if e != nil || u.Scheme != "http" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || net.ParseIP(u.Hostname()) == nil || !net.ParseIP(u.Hostname()).IsLoopback() || u.Port() == "" {
		return nil, errors.New("demo browser origin must use a loopback IP and port")
	}
	d := &demoStore{objects: map[string]*demoAsset{}, origin: origin, browserKey: id(), liveDictionary: os.Getenv("FLASH_GO_DEMO_LIVE_DICTIONARY") == "1"}
	s = s.WithMediaStore(d)
	s.demo = d
	if e = seedDemo(ctx, s.repo, s.now().UTC(), d); e != nil {
		return nil, e
	}
	return s, nil
}

func seedDemo(ctx context.Context, repo store.Repository, now time.Time, d *demoStore) error {
	st, e := load(nil)
	if e != nil {
		return e
	}
	c := &call{s: st, identity: auth.Identity{UserID: "dev", Email: "demo@example.test"}, now: now, dev: true, demo: d}
	c.in = M{"displayName": "Demo Learner", "dailyGoalMinutes": 15.0, "reminderTime": "08:00", "timezone": "Asia/Ho_Chi_Minh", "reminderEnabled": false}
	if _, e = updateProfile(c, nil, true); e != nil {
		return e
	}
	c.in = M{"action": "starter_japanese"}
	if _, e = firstDeck(c); e != nil {
		return e
	}
	english, e := newDeck(c, M{"name": "English in Motion"})
	if e != nil {
		return e
	}
	eid := str(english, "deckId")
	for _, p := range starters["starter_english"] {
		if _, e = putNote(c, id(), M{"deckId": eid, "noteTypeId": "basic", "fields": M{"front": p[0], "back": p[1]}, "tags": []string{"english", "sample"}}); e != nil {
			return e
		}
	}
	if e = starterSamples(c, eid, "starter_english"); e != nil {
		return e
	}
	archived, e := newDeck(c, M{"name": "Travel Phrases (archived)"})
	if e != nil {
		return e
	}
	aid := str(archived, "deckId")
	if _, e = putNote(c, id(), M{"deckId": aid, "noteTypeId": "basic", "fields": M{"front": "Where is the train station?", "back": "Ask for directions to the nearest station."}}); e != nil {
		return e
	}
	if _, e = transition(c, archived, "archived"); e != nil {
		return e
	}
	discarded := id()
	if _, e = putNote(c, discarded, M{"deckId": eid, "noteTypeId": "basic", "fields": M{"front": "Recover this sample", "back": "This card is available in Trash."}}); e != nil {
		return e
	}
	note := st.get("note", discarded)
	trashItem(c, note, "active")
	changeCards(c, note)
	// Real FSRS reviews use a separate learning deck and past timestamps.
	c.now = now.AddDate(0, 0, -3)
	history, e := newDeck(c, M{"name": "Field Journal"})
	if e != nil {
		return e
	}
	hid := str(history, "deckId")
	for i, p := range [][]string{{"canopy", "the upper layer of a forest"}, {"perch", "a place to rest above the ground"}, {"plumage", "a bird's feathers"}} {
		c.now = now.AddDate(0, 0, i-3)
		n, e := putNote(c, id(), M{"deckId": hid, "noteTypeId": "basic", "fields": M{"front": p[0], "back": p[1]}, "tags": []string{"nature"}})
		if e != nil {
			return e
		}
		card := str(rows(n["cards"])[0], "cardId")
		c.in = M{"mode": "deck_review", "deckId": hid, "newLimit": 1.0, "reviewLimit": 0.0}
		session, e := startReview(c)
		if e != nil {
			return e
		}
		sid := str(obj(session), "sessionId")
		c.r, _ = http.NewRequest("POST", "/v1/study/sessions/"+sid+"/reviews", nil)
		route := chi.NewRouteContext()
		route.URLParams.Add("sessionId", sid)
		c.r = c.r.WithContext(context.WithValue(ctx, chi.RouteCtxKey, route))
		// Stable fixture review keys are scoped to this empty in-memory tenant.
		event := []string{"84bc6959-1111-4de4-a9b7-02386101d540", "84bc6959-2222-4de4-a9b7-02386101d540", "84bc6959-3333-4de4-a9b7-02386101d540"}[i]
		c.in = M{"cardId": card, "reviewEventId": event, "rating": "easy", "durationMs": 36000.0}
		if _, e = submitReview(c); e != nil {
			return e
		}
	}
	puts, dels, e := st.diff()
	if e != nil {
		return e
	}
	return repo.Apply(ctx, "dev", 0, puts, dels)
}

func localRequest(r *http.Request) bool {
	host, _, e := net.SplitHostPort(r.RemoteAddr)
	ip := net.ParseIP(host)
	return e == nil && ip != nil && ip.IsLoopback()
}
func (d *demoStore) routes(r chi.Router) {
	r.Get("/demo/status", func(w http.ResponseWriter, r *http.Request) {
		if !localRequest(r) {
			fail(w, missing("Endpoint"))
			return
		}
		write(w, 200, M{"seeded": true, "data": "in-memory", "providers": "fixtures", "browserKey": d.browserKey})
	})
	r.Get("/demo/audio", func(w http.ResponseWriter, r *http.Request) {
		if !localRequest(r) {
			fail(w, missing("Endpoint"))
			return
		}
		w.Header().Set("Content-Type", "audio/wav")
		http.ServeContent(w, r, "sample.wav", time.Time{}, bytes.NewReader(demoTone()))
	})
	r.Get("/demo/media/{id}", func(w http.ResponseWriter, r *http.Request) {
		if !localRequest(r) {
			fail(w, missing("Endpoint"))
			return
		}
		d.mu.Lock()
		a := d.objects[param(r, "id")]
		if a == nil || !a.complete {
			d.mu.Unlock()
			fail(w, missing("Sample media"))
			return
		}
		// A completed sample is immutable. Serve valid byte ranges so Firefox
		// can seek or replay a downloaded clip without a spurious media error.
		mime, data := a.mime, a.data
		d.mu.Unlock()
		w.Header().Set("Content-Type", mime)
		http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(data))
	})
	r.Put("/demo/media/{id}", func(w http.ResponseWriter, r *http.Request) {
		if !localRequest(r) {
			fail(w, missing("Endpoint"))
			return
		}
		key := param(r, "id")
		d.mu.Lock()
		a := d.objects[key]
		var expected int64
		var mime string
		available := a != nil && !a.complete
		if available {
			expected, mime = a.size, a.mime
		}
		d.mu.Unlock()
		// Consume bounded rejected bodies without holding the fixture-store lock.
		// An early write can reset the Vite proxy connection during a larger upload.
		body := http.MaxBytesReader(w, r.Body, 5<<20)
		defer body.Close()
		if !available {
			_, _ = io.Copy(io.Discard, body)
			fail(w, missing("Sample upload"))
			return
		}
		if r.Header.Get("Content-Type") != mime {
			_, _ = io.Copy(io.Discard, body)
			fail(w, bad("The file type differs from the sample upload."))
			return
		}
		data, e := io.ReadAll(body)
		if e != nil || int64(len(data)) != expected || media.Check(data, mime) != nil {
			fail(w, bad("The file does not match the local upload."))
			return
		}
		d.mu.Lock()
		defer d.mu.Unlock()
		if d.objects[key] != a || a.complete {
			fail(w, missing("Sample upload"))
			return
		}
		if d.used()-len(a.data)+len(data) > demoAssetLimit {
			fail(w, unavailable("The demo media limit is reached. Restart the demo to reset it."))
			return
		}
		a.data = data
		w.WriteHeader(204)
	})
}

func (d *demoStore) used() int {
	n := 0
	for _, a := range d.objects {
		n += len(a.data)
	}
	return n
}
func (d *demoStore) Presign(_ context.Context, user, key, mime string, size int64) (r2.Upload, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if len(d.objects) >= 128 || size < 1 || size > 5<<20 {
		return r2.Upload{}, errors.New("sample upload limit")
	}
	d.objects[key] = &demoAsset{user: user, mime: mime, size: size}
	u := d.origin + "/v1/demo/media/" + key
	return r2.Upload{UploadURL: u, PublicURL: u, Key: key, ExpiresAt: time.Now().Add(5 * time.Minute)}, nil
}
func (d *demoStore) Complete(_ context.Context, user, key, mime string, size int64) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	a := d.objects[key]
	if a == nil || a.user != user || a.mime != mime || size != a.size || int64(len(a.data)) != size {
		return errors.New("invalid demo object")
	}
	a.complete = true
	return nil
}
func (d *demoStore) Get(_ context.Context, user, key string) ([]byte, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	a := d.objects[key]
	if a == nil || a.user != user || !a.complete {
		return nil, errors.New("missing demo object")
	}
	return bytes.Clone(a.data), nil
}
func (d *demoStore) Put(_ context.Context, user, key, mime string, data []byte) (string, string, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if len(d.objects) >= 128 || d.used()+len(data) > demoAssetLimit {
		return "", "", errors.New("demo storage full")
	}
	d.objects[key] = &demoAsset{user: user, mime: mime, size: int64(len(data)), data: bytes.Clone(data), complete: true}
	return key, d.origin + "/v1/demo/media/" + key, nil
}
func (d *demoStore) Export(_ context.Context, _ string, name string, in io.Reader) (string, time.Time, error) {
	b, e := io.ReadAll(io.LimitReader(in, (8<<20)+1))
	if e != nil || len(b) > 8<<20 {
		return "", time.Time{}, errors.New("demo archive too large")
	}
	mime := "text/csv"
	if strings.HasSuffix(name, ".zip") {
		mime = "application/zip"
	}
	return "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(b), time.Now().Add(5 * time.Minute), nil
}
func demoTone() []byte {
	// A short test tone rather than claiming to pronounce a user query.
	const count = 12000
	b := make([]byte, 44+count*2)
	copy(b, "RIFF")
	binary.LittleEndian.PutUint32(b[4:], uint32(len(b)-8))
	copy(b[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(b[16:], 16)
	binary.LittleEndian.PutUint16(b[20:], 1)
	binary.LittleEndian.PutUint16(b[22:], 1)
	binary.LittleEndian.PutUint32(b[24:], 16000)
	binary.LittleEndian.PutUint32(b[28:], 32000)
	binary.LittleEndian.PutUint16(b[32:], 2)
	binary.LittleEndian.PutUint16(b[34:], 16)
	copy(b[36:], "data")
	binary.LittleEndian.PutUint32(b[40:], count*2)
	for i := 0; i < count; i++ {
		env := math.Sin(math.Pi * float64(i) / count)
		x := int16(4000 * env * math.Sin(2*math.Pi*440*float64(i)/16000))
		binary.LittleEndian.PutUint16(b[44+2*i:], uint16(x))
	}
	return b
}

func (d *demoStore) imageURL() string { return d.origin + "/assets/generated-1.jpg" }
func (d *demoStore) audioURL() string { return d.origin + "/v1/demo/audio" }

// Offline demo only: named sample queries expose the demo
// assets; unknown words must never appear to have a matching pronunciation.
func (d *demoStore) search(kind string, query url.Values) M {
	q := strings.ToLower(strings.Join(strings.Fields(query.Get("q")), " "))
	results := []M{}
	if kind == "image" {
		if (q == "bird" || q == "hummingbird") && (query.Get("page") == "" || query.Get("page") == "1") {
			results = append(results, M{"externalId": "sample-hummingbird", "thumbUrl": d.imageURL(), "fullUrl": d.imageURL(), "photographer": "Field Notes sample", "sourceName": "Demo fixture"})
		}
		return M{"results": results, "hasMore": false}
	}
	lang, scope := query.Get("lang"), query.Get("scope")
	if (q == "bird" || q == "perch") && (lang == "" || lang == "en") && (scope == "" || scope == "word") {
		results = append(results, M{"candidateId": "sample-tone", "label": "Demo test tone (not pronunciation)", "accent": "other", "ipa": "", "durationMs": 750, "previewUrl": d.audioURL()})
	}
	return M{"results": results}
}
func demoSuggestions(c *call, task string) (any, error) {
	chosen := str(c.in, "providerOverride")
	if chosen == "" {
		chosen = str(profile(c), "aiProvider")
	}
	if !enum(chosen, "workers_ai", "gemini_byok") {
		return nil, bad("Unknown AI provider.")
	}
	if task == "cloze-choices" {
		if !textLimit(str(c.in, "answer"), 200) || !textLimit(str(c.in, "passage"), 2000) || num(c.in, "gapIndex") < 1 {
			return nil, bad("Select a demo Cloze gap first.")
		}
		n := int(num(c.in, "count"))
		if n < 1 || n > 5 {
			n = 3
		}
		options := []M{}
		for _, v := range []string{"paused", "landed", "wandered", "stopped", "turned", "waited"} {
			if strings.EqualFold(v, str(c.in, "answer")) {
				continue
			}
			options = append(options, M{"text": v, "rationale": "Illustrative distractor from the local demo fixture."})
			if len(options) >= n {
				break
			}
		}
		return M{"providerUsed": chosen, "suggestions": options, "excludedNote": "Sample suggestions only. No AI service was called."}, nil
	}
	word := str(c.in, "word")
	if !textLimit(word, 8) {
		return nil, bad("Enter a word for the demo suggestions.")
	}
	target := []M{}
	used := map[string]bool{}
	for _, ch := range word {
		t := string(ch)
		used[t] = true
		target = append(target, M{"kanji": t, "reading": "", "gloss": "Sample target"})
	}
	n := int(num(c.in, "count"))
	if n < 1 || n > 8 {
		n = 5
	}
	n = min(n, 12-len(used))
	out := []M{}
	for _, p := range append(stringsOf(c.in["pinnedKanji"]), []string{"回", "軍", "庫", "動", "車", "働", "転", "転", "山", "川", "田", "林", "木", "火", "水", "氷"}...) {
		if len(out) >= n {
			break
		}
		if used[p] {
			continue
		}
		used[p] = true
		out = append(out, M{"kanji": p, "gloss": "Demo candidate", "similarityType": "shape", "targetIndex": 0})
	}
	return M{"providerUsed": chosen, "targets": target, "suggestions": out}, nil
}

func demoVocabulary(word string) []ai.VocabularySense {
	switch strings.ToLower(word) {
	case "bat":
		return []ai.VocabularySense{
			{Meaning: "gậy bóng chày", Example: "He swung the bat and hit the ball.", IPA: "/bæt/"},
			{Meaning: "con dơi", Example: "A bat flew out of the cave.", IPA: "/bæt/"},
		}
	case "come across":
		return []ai.VocabularySense{
			{Meaning: "tình cờ bắt gặp", Example: "Did you come across any old photos?", IPA: "/kʌm əˈkrɔs/"},
		}
	case "keep up":
		return []ai.VocabularySense{
			{Meaning: "theo kịp", Example: "Please slow down so I can keep up.", IPA: "/kiːp ʌp/"},
		}
	case "hello":
		return []ai.VocabularySense{
			{Meaning: "xin chào", Example: "I waved and said hello.", IPA: "/həˈloʊ/"},
		}
	}
	return []ai.VocabularySense{}
}
