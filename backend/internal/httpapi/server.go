package httpapi

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/namtruong244/flash-go/backend/internal/auth"
	"github.com/namtruong244/flash-go/backend/internal/store"
	"github.com/oklog/ulid/v2"
)

type M = map[string]any
type state struct {
	by  map[string]map[string]M
	old map[string]store.Record
}

func (s *state) get(kind, id string) M { return s.by[kind][id] }
func (s *state) set(kind, id string, v M) {
	if s.by[kind] == nil {
		s.by[kind] = map[string]M{}
	}
	s.by[kind][id] = v
}
func (s *state) del(kind, id string) { delete(s.by[kind], id) }
func (s *state) all(kind string) []M {
	out := []M{}
	keys := []string{}
	for k := range s.by[kind] {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	for _, k := range keys {
		out = append(out, s.by[kind][k])
	}
	return out
}
func load(records []store.Record) (*state, error) {
	s := &state{map[string]map[string]M{}, map[string]store.Record{}}
	for _, r := range records {
		var v M
		if err := json.Unmarshal(r.Data, &v); err != nil || v == nil {
			return nil, errors.New("invalid stored record")
		}
		if r.Kind == "media" && str(v, "source") == "starter_seed" && str(v, "filename") == "hummingbird.png" {
			v["filename"] = starterImageName
			v["mimeType"] = "image/jpeg"
			v["publicUrl"] = strings.TrimSuffix(str(v, "publicUrl"), "/assets/generated-1.png") + "/assets/generated-1.jpg"
		}
		s.set(r.Kind, r.ID, v)
		s.old[r.Kind+"\x00"+r.ID] = r
	}
	if e := overlayPreset(s); e != nil {
		return nil, e
	}
	return s, nil
}
func (s *state) diff() ([]store.Record, []store.Record, error) {
	var puts, deletes []store.Record
	seen := map[string]bool{}
	for kind, rs := range s.by {
		for id, v := range rs {
			k := kind + "\x00" + id
			seen[k] = true
			b, e := json.Marshal(v)
			if e != nil {
				return nil, nil, e
			}
			if !bytes.Equal(b, s.old[k].Data) {
				puts = append(puts, store.Record{Kind: kind, ID: id, Data: b})
			}
		}
	}
	for k, v := range s.old {
		if !seen[k] {
			deletes = append(deletes, v)
		}
	}
	return puts, deletes, nil
}

type problem struct {
	code    string
	status  int
	message string
}

func (e problem) Error() string        { return e.message }
func bad(message string) error         { return problem{"validation_error", 400, message} }
func missing(kind string) error        { return problem{"not_found", 404, kind + " not found."} }
func conflict(message string) error    { return problem{"conflict", 409, message} }
func unavailable(message string) error { return problem{"unavailable", 503, message} }
func write(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if status != 204 {
		if data == nil {
			data = M{}
		}
		_ = json.NewEncoder(w).Encode(data)
	}
}
func fail(w http.ResponseWriter, e error) {
	var p problem
	if !errors.As(e, &p) {
		slog.Error("flash go request failed", "type", fmt.Sprintf("%T", e))
		p = problem{"internal_error", 500, "Could not complete the request."}
	}
	write(w, p.status, M{"code": p.code, "message": p.message, "details": M{}})
}
func str(m M, k string) string { v, _ := m[k].(string); return v }
func num(m M, k string) float64 {
	switch v := m[k].(type) {
	case float64:
		return v
	case int:
		return float64(v)
	case int64:
		return float64(v)
	}
	return 0
}
func flag(m M, k string) bool { v, _ := m[k].(bool); return v }
func obj(v any) M {
	if m, ok := v.(M); ok && m != nil {
		return m
	}
	return M{}
}
func arr(v any) []any {
	if x, ok := v.([]any); ok && x != nil {
		return x
	}
	return []any{}
}
func stringsOf(v any) []string {
	if a, ok := v.([]string); ok {
		return a
	}
	out := []string{}
	for _, x := range arr(v) {
		if t, ok := x.(string); ok {
			out = append(out, t)
		}
	}
	return out
}
func rows(v any) []M {
	if a, ok := v.([]M); ok {
		return a
	}
	out := []M{}
	for _, x := range arr(v) {
		out = append(out, obj(x))
	}
	return out
}
func asMap(v any) M { b, _ := json.Marshal(v); var m M; _ = json.Unmarshal(b, &m); return obj(m) }
func into(v any, dst any) error {
	b, e := json.Marshal(v)
	if e != nil {
		return e
	}
	return json.Unmarshal(b, dst)
}
func cp(m M) M {
	n := M{}
	for k, v := range m {
		n[k] = v
	}
	return n
}
func stamp(t time.Time) string               { return t.UTC().Format(time.RFC3339Nano) }
func when(m M, k string) time.Time           { t, _ := time.Parse(time.RFC3339Nano, str(m, k)); return t }
func id() string                             { return ulid.Make().String() }
func param(r *http.Request, k string) string { return chi.URLParam(r, k) }
func textLimit(s string, n int) bool {
	return strings.TrimSpace(s) != "" && utf8.RuneCountInString(s) <= n
}
func enum(s string, vs ...string) bool { return slices.Contains(vs, s) }
func limit(r *http.Request, def, max int) int {
	n, e := strconv.Atoi(r.URL.Query().Get("limit"))
	if e != nil || n < 1 {
		return def
	}
	return min(n, max)
}
func page(items []M, key, cursor string, n int) ([]M, any, error) {
	start := 0
	if cursor != "" {
		b, e := base64.RawURLEncoding.DecodeString(cursor)
		if e != nil {
			return nil, nil, bad("Invalid cursor.")
		}
		i := slices.IndexFunc(items, func(m M) bool { return str(m, key) == string(b) })
		if i < 0 {
			return nil, nil, bad("Cursor is no longer available.")
		}
		start = i + 1
	}
	end := min(len(items), start+n)
	var next any
	if end < len(items) {
		next = base64.RawURLEncoding.EncodeToString([]byte(str(items[end-1], key)))
	}
	return items[start:end], next, nil
}

type Server struct {
	repo     store.Repository
	verifier *auth.Verifier
	dev      bool
	origin   string
	key      []byte
	now      func() time.Time
	media    func() (MediaStore, error)
	demo     *demoStore
}
type call struct {
	s        *state
	r        *http.Request
	in       M
	identity auth.Identity
	now      time.Time
	dev      bool
	media    func() (MediaStore, error)
	demo     *demoStore
}
type endpoint func(*call) (any, error)

func New(repo store.Repository, verifier *auth.Verifier, dev bool, origin string, key []byte) *Server {
	return &Server{repo: repo, verifier: verifier, dev: dev, origin: origin, key: key, now: time.Now, media: r2FromEnv}
}
func FromEnv(ctx context.Context, lambda bool) (*Server, error) {
	if os.Getenv("FLASH_GO_DEMO") == "1" {
		return demoFromEnv(ctx, lambda)
	}
	if e := auth.LoadParameters(ctx); e != nil {
		return nil, e
	}
	v, e := auth.NewFromEnv(lambda)
	if e != nil {
		return nil, e
	}
	dev := !lambda && os.Getenv("FLASH_GO_DEV_AUTH") == "1"
	var repo store.Repository
	table := os.Getenv("DYNAMODB_TABLE")
	if table == "" && dev {
		if local := os.Getenv("FLASH_GO_LOCAL_DATA"); local != "" {
			repo, e = store.NewFile(local)
			if e != nil {
				return nil, e
			}
		} else {
			repo = store.NewMemory()
		}
	} else {
		if table == "" {
			return nil, errors.New("DYNAMODB_TABLE is required")
		}
		local := ""
		if !lambda {
			local = os.Getenv("DYNAMODB_ENDPOINT")
		}
		repo, e = store.NewDynamo(ctx, table, local)
		if e != nil {
			return nil, e
		}
	}
	raw := os.Getenv("AES_KEY")
	key, e := base64.StdEncoding.DecodeString(raw)
	if raw != "" && (e != nil || len(key) != 32) {
		return nil, errors.New("AES_KEY must be 32 bytes in base64")
	}
	return New(repo, v, dev, os.Getenv("ALLOWED_ORIGIN"), key), nil
}
func (s *Server) handle(status int, f endpoint) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ident, e := s.verifier.Verify(r)
		if e != nil {
			if errors.Is(e, auth.ErrOrigin) {
				fail(w, problem{"forbidden", 403, "Forbidden origin."})
			} else if errors.Is(e, auth.ErrNotAllowed) {
				fail(w, problem{"forbidden", 403, "This account is not on the invitation list."})
			} else {
				fail(w, problem{"unauthorized", 401, "Sign in to continue."})
			}
			return
		}
		in := M{}
		if r.Body != nil && (r.Method == "POST" || r.Method == "PATCH" || r.Method == "PUT") {
			d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<20))
			if e = d.Decode(&in); e != nil && !errors.Is(e, io.EOF) {
				fail(w, bad("Invalid or oversized JSON body."))
				return
			}
			var tail any
			if e = d.Decode(&tail); !errors.Is(e, io.EOF) || in == nil {
				fail(w, bad("Expected a single JSON object."))
				return
			}
		}
		now := s.now().UTC()
		for tries := 0; tries < 3; tries++ {
			rs, v, e := s.repo.Load(r.Context(), ident.UserID)
			if errors.Is(e, store.ErrConflict) {
				continue
			}
			if e != nil {
				fail(w, e)
				return
			}
			st, e := load(rs)
			if e != nil {
				fail(w, e)
				return
			}
			header := r.Header.Get("X-Device-Session-Id")
			if !s.dev && r.URL.Path != "/v1/auth/sessions/register" {
				ds := st.get("device", header)
				if ds == nil || flag(ds, "revoked") || str(ds, "tokenFamily") != ident.TokenFamily || !when(ds, "expiresAt").After(now) {
					fail(w, problem{"device_session_invalid", 401, "This device session is not active."})
					return
				}
			}
			data, e := f(&call{s: st, r: r, in: in, identity: ident, now: now, dev: s.dev, media: s.media, demo: s.demo})
			if e != nil {
				fail(w, e)
				return
			}
			puts, dels, e := st.diff()
			if e != nil {
				fail(w, e)
				return
			}
			if len(puts)+len(dels) > 0 {
				e = s.repo.Apply(r.Context(), ident.UserID, v, puts, dels)
				if errors.Is(e, store.ErrConflict) {
					continue
				}
				if errors.Is(e, store.ErrTooLarge) {
					fail(w, problem{"operation_too_large", 413, "This change exceeds one safe storage transaction. Use a smaller batch."})
					return
				}
				if e != nil {
					fail(w, e)
					return
				}
			}
			s.finishDeckProjection(r.Context(), ident.UserID, puts, data)
			write(w, status, data)
			return
		}
		fail(w, conflict("Data changed on another device. Please retry."))
	}
}
func (s *Server) Router() http.Handler {
	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			if !s.dev && s.origin != "" {
				w.Header().Add("Vary", "Origin")
				if r.Header.Get("Origin") == s.origin {
					w.Header().Set("Access-Control-Allow-Origin", s.origin)
					w.Header().Set("Access-Control-Allow-Methods", "GET, POST, DELETE, PATCH, PUT, OPTIONS")
					w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Device-Session-Id, Idempotency-Key")
				}
			}
			if e := s.verifier.CheckOrigin(r); e != nil {
				fail(w, problem{"forbidden", 403, "Forbidden origin."})
				return
			}
			if r.Method == http.MethodOptions {
				w.WriteHeader(204)
				return
			}
			next.ServeHTTP(w, r)
		})
	})
	r.Get("/healthz", func(w http.ResponseWriter, r *http.Request) { write(w, 200, M{"status": "ok"}) })
	r.NotFound(func(w http.ResponseWriter, r *http.Request) { fail(w, missing("Endpoint")) })
	r.MethodNotAllowed(func(w http.ResponseWriter, r *http.Request) {
		fail(w, problem{"method_not_allowed", 405, "Method not allowed."})
	})
	r.Route("/v1", func(r chi.Router) {
		if s.demo != nil {
			s.demo.routes(r)
		}
		s.coreRoutes(r)
		s.reviewRoutes(r)
		s.editorRoutes(r)
		s.contentRoutes(r)
		s.progressRoutes(r)
	})
	return r
}
