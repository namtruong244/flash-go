package httpapi

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"time"

	"github.com/namtruong244/flash-go/backend/internal/csvio"
	"github.com/namtruong244/flash-go/backend/internal/store"
)

// One receipt and one partition revision advance atomically with each group
// of complete notes. A lost response can therefore never leave a committed
// note without a cursor, even when the learner explicitly allows duplicates.
const (
	importKind     = "importReceipt"
	importLifetime = 7 * 24 * time.Hour
	// Leave room for projected index keys, the receipt and revision row.
	batchBytes       = 3 << 20
	maxPreparedBytes = 64 << 20
)

var importKeyPattern = regexp.MustCompile(`^[a-zA-Z0-9._:-]{1,128}$`)

type importReceipt struct {
	Fingerprint string        `json:"fingerprint"`
	SchemaHash  string        `json:"schemaHash"`
	Fields      []csvio.Field `json:"fields"`
	// Next is an ordinal in the validated CSV (not a physical line number).
	// Retain only ordinals, never a second copy of the learner's vocabulary.
	Next       int   `json:"next"`
	Skipped    []int `json:"skipped"`
	AddedNotes int   `json:"addedNotes"`
	AddedCards int   `json:"addedCards"`
	Invalid    int   `json:"invalid"`
	Complete   bool  `json:"complete"`
	TTL        int64 `json:"ttl"`
}

func importHash(v any) string {
	b, _ := json.Marshal(v) // Request JSON and persisted note types are JSON values.
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func (p importReceipt) result(rows []csvio.Row) (M, error) {
	if !p.Complete || p.Next != len(rows) || p.AddedNotes+len(p.Skipped) != len(rows) {
		return nil, conflict("The saved import receipt does not match the file.")
	}
	labels := make([]string, 0, len(p.Skipped))
	for _, i := range p.Skipped {
		if i < 0 || i >= len(rows) {
			return nil, conflict("Invalid saved import position.")
		}
		labels = append(labels, rows[i].Primary)
	}
	return M{"addedNotes": p.AddedNotes, "addedCards": p.AddedCards, "skippedDuplicates": labels, "skippedInvalidRows": p.Invalid}, nil
}

// Reconstruct a completed response from the same request and the original
// field names. Later note edits, deck deletion and field reordering must not
// change the acknowledged counts or the keys shown in the completion dialog.
func (p importReceipt) replay(in M) (M, error) {
	var mapping map[string]string
	if err := into(in["columnMapping"], &mapping); err != nil {
		return nil, bad("Invalid column mapping.")
	}
	parsed, err := csvio.Preview(str(in, "content"), str(in, "delimiter"), mapping, p.Fields, nil)
	if err != nil {
		return nil, conflict("The saved import receipt does not match the file.")
	}
	return p.result(parsed.Rows)
}

// commitImport is used inside Server.handle for authentication, body limits
// and error encoding. Take a private revisioned snapshot; the generic handler
// must not re-apply any of these writes after the final batch.
func (s *Server) commitImport(req *call) (any, error) {
	if _, ok := req.in["columnMapping"].(M); !ok {
		return nil, bad("Provide a column mapping.")
	}
	for _, k := range []string{"skipDuplicates", "skipInvalidRows"} {
		if v, ok := req.in[k]; ok {
			if _, valid := v.(bool); !valid {
				return nil, bad(k + " must be a boolean.")
			}
		}
	}
	hash := importHash(req.in)
	receiptID := importHash("body:" + hash)
	if keys := req.r.Header.Values("Idempotency-Key"); len(keys) > 0 {
		if len(keys) != 1 || !importKeyPattern.MatchString(keys[0]) {
			return nil, bad("Idempotency-Key must be 1 to 128 letters, numbers, dots, colons, underscores or hyphens.")
		}
		receiptID = importHash("key:" + keys[0])
	}
	for attempt := 0; attempt < 5; attempt++ {
		data, err := s.runImport(req, hash, receiptID)
		if errors.Is(err, store.ErrConflict) {
			continue
		}
		if errors.Is(err, store.ErrTooLarge) {
			return nil, problem{"operation_too_large", 413, "The mapped data is too large. Reduce the number of rows or field sizes."}
		}
		var p problem
		if err != nil && !errors.As(err, &p) {
			return nil, problem{"import_interrupted", 503, "Import interrupted. Some rows may be saved. Retry the same file, options and Idempotency-Key to resume."}
		}
		return data, err
	}
	return nil, conflict("The library changed during import. Retry with the same file, options and Idempotency-Key to resume.")
}

func (s *Server) runImport(req *call, hash, receiptID string) (any, error) {
	user, ctx := req.identity.UserID, req.r.Context()
	rs, revision, err := s.repo.Load(ctx, user)
	if err != nil {
		return nil, err
	}
	st, err := load(rs)
	if err != nil {
		return nil, err
	}
	c := *req
	c.s = st
	authorize := func() error {
		if !s.dev {
			d := st.get("device", c.r.Header.Get("X-Device-Session-Id"))
			if d == nil || flag(d, "revoked") || str(d, "tokenFamily") != c.identity.TokenFamily || !when(d, "expiresAt").After(s.now()) {
				return problem{"device_session_invalid", 401, "This device session is not active."}
			}
		}
		return ctx.Err()
	}
	if err = authorize(); err != nil {
		return nil, err
	}

	receipt := importReceipt{}
	if old := st.get(importKind, receiptID); old != nil && int64(num(old, "ttl")) > s.now().Unix() {
		if err = into(old, &receipt); err != nil {
			return nil, err
		}
		if receipt.Fingerprint != hash {
			return nil, conflict("This Idempotency-Key is already associated with a different import.")
		}
		if receipt.Complete {
			return receipt.replay(c.in)
		}
	}
	parsed, err := csvPreview(&c)
	if err != nil {
		return nil, err
	}
	if len(parsed.InvalidRows) > 0 && !flag(c.in, "skipInvalidRows") {
		return nil, bad("Correct invalid rows or choose to skip them.")
	}
	nt := st.get("noteType", str(c.in, "noteTypeId"))
	fields := []csvio.Field{}
	if err = into(nt["fields"], &fields); err != nil {
		return nil, err
	}
	schema := importHash(M{"kind": nt["kind"], "fields": fields, "templates": nt["templates"]})
	if receipt.Fingerprint == "" {
		receipt = importReceipt{Fingerprint: hash, Fields: fields, SchemaHash: schema, Invalid: len(parsed.InvalidRows)}
	}
	if receipt.SchemaHash != schema || receipt.Invalid != len(parsed.InvalidRows) ||
		receipt.Next < 0 || receipt.Next > len(parsed.Rows) || receipt.Next != receipt.AddedNotes+len(receipt.Skipped) {
		return nil, conflict("The note type or row mapping changed during import. Restore the original definition before resuming.")
	}
	// Normally setup has already seeded these; never persist a note without
	// its type if an older account is initialized by csvPreview.
	initial := []store.Record{}
	for _, kind := range []string{"noteType", "preset"} {
		for key, item := range st.by[kind] {
			if _, ok := st.old[kind+"\x00"+key]; !ok {
				blob, e := json.Marshal(item)
				if e != nil {
					return nil, e
				}
				initial = append(initial, store.Record{Kind: kind, ID: key, Data: blob})
			}
		}
	}
	// Validate the entire remainder, including card generation and media
	// references, before exposing a single new row to the learner.
	batches, err := prepareImport(&c, parsed.Rows, &receipt, initial, receiptID)
	if err != nil {
		return nil, err
	}
	for _, batch := range batches {
		if err = authorize(); err != nil {
			return nil, err
		}
		if err = s.repo.Apply(ctx, user, revision, batch, nil); err != nil {
			return nil, err
		}
		revision++
	}
	return receipt.result(parsed.Rows)
}

// prepareImport uses a fresh scratch state per new note. This keeps the normal
// editor's validation and generated cards without repeatedly sorting or scanning
// the entire destination deck for each new row.
func prepareImport(c *call, valid []csvio.Row, p *importReceipt, initial []store.Record, receiptID string) ([][]store.Record, error) {
	skipDuplicates, ok := c.in["skipDuplicates"].(bool)
	if !ok {
		skipDuplicates = true
	}
	batches := [][]store.Record{}
	batch := initial
	size, total := 0, 0
	for _, r := range initial {
		size += len(r.Data) + 4096
	}
	flush := func(final bool) error {
		p.Complete = final
		p.TTL = c.now.Add(importLifetime).Unix()
		// Use canonical map order, as in state.diff, to prevent a read-only
		// request from rewriting a receipt just to reorder its JSON fields.
		payload, e := json.Marshal(asMap(p))
		if e != nil {
			return e
		}
		if len(payload) > 380<<10 {
			return store.ErrTooLarge
		}
		batch = append(batch, store.Record{Kind: importKind, ID: receiptID, Data: payload})
		batches = append(batches, batch)
		batch = nil
		size = 0
		return nil
	}

	for i := p.Next; i < len(valid); i++ {
		if err := c.r.Context().Err(); err != nil {
			return nil, err
		}
		row := valid[i]
		if skipDuplicates && row.Duplicate {
			p.Skipped = append(p.Skipped, i)
			p.Next++
			continue
		}
		rc := *c
		rc.s = &state{by: map[string]map[string]M{
			"deck": c.s.by["deck"], "noteType": c.s.by["noteType"], "media": c.s.by["media"],
		}}
		nid := id()
		note, e := putNote(&rc, nid, M{"deckId": c.in["deckId"], "noteTypeId": c.in["noteTypeId"], "fields": row.Fields, "tags": row.Tags})
		if e != nil {
			return nil, bad(fmt.Sprintf("Row %d: %s", row.RowNumber, e.Error()))
		}
		var group []store.Record
		bytes := 0
		for _, kind := range []string{"note", "card"} {
			for key, v := range rc.s.by[kind] {
				if c.s.get(kind, key) != nil {
					return nil, store.ErrConflict
				}
				b, err := json.Marshal(v)
				if err != nil {
					return nil, err
				}
				if len(b) > 380<<10 {
					return nil, store.ErrTooLarge
				}
				group = append(group, store.Record{Kind: kind, ID: key, Data: b})
				bytes += len(b) + 4096
				total += len(b) + 128
			}
		}
		if total > maxPreparedBytes || len(group)+1 > store.MaxChanges || bytes > batchBytes {
			return nil, store.ErrTooLarge
		}
		if len(batch)+len(group)+1 > store.MaxChanges || size+bytes > batchBytes {
			if err := flush(false); err != nil {
				return nil, err
			}
		}
		batch = append(batch, group...)
		size += bytes
		p.Next++
		p.AddedNotes++
		p.AddedCards += len(rows(note["cards"]))
	}
	if err := flush(true); err != nil {
		return nil, err
	}
	return batches, nil
}
