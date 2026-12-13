package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/namtruong244/flash-go/backend/internal/store"
)

const bulkKind = "bulkNoteReceipt"

// applyBulkNotes keeps each note and its cards, and progress, in the same
// transaction. The request is validated against a single snapshot before
// applying anything; subsequent concurrent changes are detected by revision.
// A retry uses the same receipt instead of modifying previously counted notes.
func (s *Server) applyBulkNotes(req *call) (any, error) {
	ids := stringsOf(req.in["noteIds"])
	if len(ids) < 1 || len(ids) > 200 || len(arr(req.in["noteIds"])) != len(ids) {
		return nil, bad("Select 1–200 valid note IDs.")
	}
	for _, key := range []string{"deleteToTrash", "suspend"} {
		if v, ok := req.in[key]; ok {
			if _, ok := v.(bool); !ok {
				return nil, bad(key + " must be a boolean.")
			}
		}
	}
	if v, ok := req.in["moveToDeckId"]; ok {
		if _, ok := v.(string); !ok {
			return nil, bad("The target deck ID must be text.")
		}
	}
	if v, ok := req.in["addTags"]; ok {
		if _, ok := v.([]any); !ok || len(stringsOf(v)) != len(arr(v)) {
			return nil, bad("Tags must be a list of text values.")
		}
	}
	seen := map[string]bool{}
	unique := []string{}
	for _, id := range ids {
		if !seen[id] {
			seen[id] = true
			unique = append(unique, id)
		}
	}
	fingerprint := importHash(req.in)
	receiptID := importHash("bulk-body:" + fingerprint)
	if keys := req.r.Header.Values("Idempotency-Key"); len(keys) > 0 {
		if len(keys) != 1 || !importKeyPattern.MatchString(keys[0]) {
			return nil, bad("Idempotency-Key must be 1 to 128 letters, numbers, dots, colons, underscores or hyphens.")
		}
		receiptID = importHash("bulk-key:" + keys[0])
	}
	for attempt := 0; attempt < 5; attempt++ {
		out, e := s.bulkAttempt(req, unique, receiptID, fingerprint)
		if errors.Is(e, store.ErrConflict) {
			continue
		}
		if errors.Is(e, store.ErrTooLarge) {
			return nil, problem{"operation_too_large", 413, "One note change exceeds the storage limit."}
		}
		var p problem
		if e != nil && !errors.As(e, &p) {
			return nil, problem{"bulk_interrupted", 503, "The update was interrupted. Retry the same selection and options with the same Idempotency-Key to finish."}
		}
		return out, e
	}
	return nil, conflict("The library changed during your update. Retry with the same options to finish.")
}

type bulkReceipt struct {
	Fingerprint string `json:"fingerprint"`
	Next        int    `json:"next"`
	Cards       int    `json:"cards"`
	TTL         int64  `json:"ttl"`
}

func (x bulkReceipt) result() M { return M{"affectedNotes": x.Next, "affectedCards": x.Cards} }

type bulkGroup struct {
	records      []store.Record
	cards, bytes int
}

func (s *Server) bulkAttempt(req *call, ids []string, key, fingerprint string) (M, error) {
	ctx, user := req.r.Context(), req.identity.UserID
	records, version, e := s.repo.Load(ctx, user)
	if e != nil {
		return nil, e
	}
	st, e := load(records)
	if e != nil {
		return nil, e
	}
	authorize := func() error {
		if !s.dev {
			d := st.get("device", req.r.Header.Get("X-Device-Session-Id"))
			if d == nil || flag(d, "revoked") || str(d, "tokenFamily") != req.identity.TokenFamily || !when(d, "expiresAt").After(s.now()) {
				return problem{"device_session_invalid", 401, "This device session is not active."}
			}
		}
		return ctx.Err()
	}
	if e = authorize(); e != nil {
		return nil, e
	}
	p := bulkReceipt{Fingerprint: fingerprint, TTL: s.now().Add(7 * 24 * time.Hour).Unix()}
	if old := st.get(bulkKind, key); old != nil && int64(num(old, "ttl")) > s.now().Unix() {
		if e = into(old, &p); e != nil {
			return nil, e
		}
		if p.Fingerprint != fingerprint {
			return nil, conflict("This Idempotency-Key was used for another note update.")
		}
		if p.Next < 0 || p.Next > len(ids) || p.Cards < 0 {
			return nil, store.ErrInvalid
		}
		if p.Next == len(ids) {
			return p.result(), nil
		}
	}
	c := *req
	c.s = st
	c.in = cp(req.in)
	c.in["noteIds"] = ids[p.Next:]
	previous := p.Next
	groups := map[string]*bulkGroup{}
	for _, id := range ids[p.Next:] {
		groups[id] = &bulkGroup{}
	}
	_, e = bulk(&c)
	if e != nil {
		if previous > 0 {
			return nil, conflict(fmt.Sprintf("%d notes were updated before the library changed. Check the remaining selection before resuming.", previous))
		}
		return nil, e
	}
	add := func(g *bulkGroup, kind, key string, m M) error {
		val, e := json.Marshal(m)
		if e != nil {
			return e
		}
		if bytes.Equal(st.old[kind+"\x00"+key].Data, val) {
			return nil
		}
		if len(val) > 380<<10 {
			return store.ErrTooLarge
		}
		g.records = append(g.records, store.Record{Kind: kind, ID: key, Data: val})
		g.bytes += len(val) + 4096
		return nil
	}
	for _, id := range ids[previous:] {
		if e = add(groups[id], "note", id, st.get("note", id)); e != nil {
			return nil, e
		}
	}
	for key, card := range st.by["card"] {
		if g := groups[str(card, "noteId")]; g != nil && str(card, "status") != "retired" {
			g.cards++
			if e = add(g, "card", key, card); e != nil {
				return nil, e
			}
		}
	}
	var batch []store.Record
	bytes := 0
	flush := func() error {
		if e := authorize(); e != nil {
			return e
		}
		body, e := json.Marshal(asMap(p))
		if e != nil {
			return e
		}
		batch = append(batch, store.Record{Kind: bulkKind, ID: key, Data: body})
		if e = s.repo.Apply(ctx, user, version, batch, nil); e != nil {
			return e
		}
		version++
		batch = nil
		bytes = 0
		return nil
	}
	// Check all groups against per-transaction limits before exposing updates.
	for _, g := range groups {
		if len(g.records) >= store.MaxChanges || g.bytes >= batchBytes {
			return nil, store.ErrTooLarge
		}
	}
	for _, id := range ids[previous:] {
		g := groups[id]
		if len(batch)+len(g.records) >= store.MaxChanges || bytes+g.bytes >= batchBytes {
			if e = flush(); e != nil {
				return nil, e
			}
		}
		batch = append(batch, g.records...)
		bytes += g.bytes
		p.Next++
		// An eligible but unchanged card can be absent in the diff. Report the
		// whole note group as affected, consistent with the non-batched behavior.
		p.Cards += g.cards
	}
	if e = flush(); e != nil {
		return nil, e
	}
	return p.result(), nil
}
