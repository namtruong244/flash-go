package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"github.com/namtruong244/flash-go/backend/internal/store"
)

// Each user can have at most one published schedule awaiting materialization.
// The preset, assignment, receipt and all pages commit in ONE revision. The
// API reads those pages until the last physical card write has been confirmed.
// Neither pending pages nor their receipt may expire underneath a reader.
const (
	schedulePage    = "schedulePage"
	scheduleReceipt = "scheduleReceipt"
	schedulePerPage = 256
)

// overlayPreset runs at the end of load. Keep the logical baseline in old so
// unrelated mutations never try to materialize thousands of cards. A review,
// undo or edit stores the logical card together with its scheduleRevision.
// The source fingerprint also protects independent writers and deleted cards.
func overlayPreset(st *state) error {
	for _, page := range st.by[schedulePage] {
		job := str(page, "job")
		if job == "" || len(obj(page["changes"])) == 0 {
			return store.ErrInvalid
		}
		for cid, value := range obj(page["changes"]) {
			card := st.get("card", cid)
			if card == nil || str(card, "scheduleRevision") == job {
				continue
			}
			delta := obj(value)
			if str(delta, "before") == "" || when(delta, "due").IsZero() {
				return store.ErrInvalid
			}
			if importHash(card["fsrs"]) != str(delta, "before") {
				continue // A newer interval wins, never rewind it.
			}
			applyInterval(card, delta, job)
			k := "card\x00" + cid
			original := st.old[k]
			data, err := json.Marshal(card)
			if err != nil {
				return err
			}
			original.Data = data
			st.old[k] = original
		}
	}
	return nil
}

func applyInterval(card, delta M, job string) {
	fs := obj(card["fsrs"])
	for _, k := range []string{"due", "scheduledDays", "step"} {
		fs[k] = delta[k]
	}
	card["fsrs"], card["scheduleRevision"] = fs, job
}

// prepareSchedule runs only after presetSave has validated every affected
// card. Keep FSRS memory, historical ratings, and unrelated fields verbatim.
// New/learning cards that need no interval change do not use write capacity.
func prepareSchedule(st *state, key, fingerprint string, response M, c *call) ([]store.Record, bool, error) {
	puts, deletes, err := st.diff()
	if err != nil || len(deletes) != 0 {
		return nil, false, store.ErrInvalid
	}
	job := id()
	var base, cards []store.Record
	changes := M{}
	total := 0
	for _, r := range puts {
		switch r.Kind {
		case "preset", "deck", "noteType":
			base = append(base, r)
		case "card":
			var original M
			if json.Unmarshal(st.old["card\x00"+r.ID].Data, &original) != nil {
				return nil, false, store.ErrInvalid
			}
			before := obj(original["fsrs"])
			next := obj(st.get("card", r.ID)["fsrs"])
			if when(before, "due").Equal(when(next, "due")) &&
				num(before, "scheduledDays") == num(next, "scheduledDays") && num(before, "step") == num(next, "step") {
				continue
			}
			change := M{"before": importHash(before), "due": next["due"], "scheduledDays": next["scheduledDays"], "step": next["step"]}
			applyInterval(original, change, job)
			r.Data, err = json.Marshal(original)
			if err != nil {
				return nil, false, err
			}
			if len(r.Data) > 380<<10 {
				return nil, false, store.ErrTooLarge
			}
			changes[r.ID] = change
			cards = append(cards, r)
			total += len(r.Data) + 4096
			if total > maxPreparedBytes {
				return nil, false, store.ErrTooLarge
			}
		}
	}
	for _, r := range base {
		total += len(r.Data) + 4096
	}
	receipt := M{"fingerprint": fingerprint, "result": response, "job": job}
	staged := len(base)+len(cards)+1 > store.MaxChanges || total > batchBytes-4096
	if staged {
		// Each page is deliberately well below the item limit. Reject above
		// the aggregate budget before publishing anything, never halfway.
		for group := range slices.Chunk(cards, schedulePerPage) {
			page := M{}
			for _, card := range group {
				page[card.ID] = changes[card.ID]
			}
			raw, e := json.Marshal(M{"job": job, "receipt": key, "changes": page})
			if e != nil {
				return nil, false, e
			}
			base = append(base, store.Record{Kind: schedulePage, ID: fmt.Sprintf("%s-%d", job, len(base)), Data: raw})
		}
	} else {
		base = append(base, cards...)
		receipt["ttl"] = c.now.Add(importLifetime).Unix()
	}
	raw, err := json.Marshal(receipt)
	if err != nil {
		return nil, false, err
	}
	base = append(base, store.Record{Kind: scheduleReceipt, ID: key, Data: raw})
	total = 0
	for _, r := range base {
		total += len(r.Data) + 4096
		if len(r.Data) > 380<<10 {
			return nil, false, store.ErrTooLarge
		}
	}
	if len(base) > store.MaxChanges || total > batchBytes || staged && len(changes) == 0 {
		return nil, false, store.ErrTooLarge
	}
	return base, staged, nil
}

// savePreset wraps the single-snapshot domain implementation. A retry always
// reloads before computing work; stale plans are never written at a new revision.
func (s *Server) savePreset(update bool) endpoint {
	return func(req *call) (any, error) {
		if v, ok := req.in["applyToExistingNow"]; ok {
			if _, valid := v.(bool); !valid {
				return nil, bad("applyToExistingNow must be a boolean.")
			}
		}
		if v, ok := req.in["applyToDeckId"]; ok {
			if _, valid := v.(string); !valid {
				return nil, bad("applyToDeckId must be a deck ID.")
			}
		}
		fingerprint := importHash(M{"update": update, "id": param(req.r, "presetId"), "body": req.in})
		key := importHash("body:" + fingerprint)
		headers := req.r.Header.Values("Idempotency-Key")
		if len(headers) > 0 {
			if len(headers) != 1 || !importKeyPattern.MatchString(headers[0]) {
				return nil, bad("Invalid Idempotency-Key.")
			}
			key = importHash("key:" + headers[0])
		}
		for attempt := 0; attempt < 7; attempt++ {
			result, err := s.advancePreset(req, update, len(headers) != 0, key, fingerprint)
			if errors.Is(err, store.ErrConflict) || err == nil && result == nil {
				continue
			}
			if errors.Is(err, store.ErrTooLarge) {
				return nil, problem{"operation_too_large", 413, "This schedule exceeds the safe transaction limit. No new schedule was published."}
			}
			var p problem
			if err != nil && !errors.As(err, &p) {
				return nil, problem{"schedule_interrupted", 503, "The schedule may already be active. Retry with the same settings and Idempotency-Key to finish saving."}
			}
			return result, err
		}
		return nil, conflict("The library changed while saving. Retry with the same settings and Idempotency-Key.")
	}
}

func (s *Server) advancePreset(req *call, update, keyed bool, key, fingerprint string) (M, error) {
	user, ctx := req.identity.UserID, req.r.Context()
	raw, rev, err := s.repo.Load(ctx, user)
	if err != nil {
		return nil, err
	}
	st, err := load(raw)
	if err != nil {
		return nil, err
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
	if err = authorize(); err != nil {
		return nil, err
	}
	write := func(puts, deletes []store.Record) error {
		if e := authorize(); e != nil {
			return e
		}
		if e := s.repo.Apply(ctx, user, rev, puts, deletes); e != nil {
			return e
		}
		rev++
		return nil
	}
	if receipt := st.get(scheduleReceipt, key); receipt != nil {
		ttl := int64(num(receipt, "ttl"))
		if (ttl == 0 || ttl > s.now().Unix()) && str(receipt, "fingerprint") != fingerprint {
			return nil, conflict("This Idempotency-Key was used for different preset settings.")
		}
		// A PUT with no explicit key may deliberately reapply A after B.
		// Re-evaluate it rather than silently returning an old result.
		if ttl > s.now().Unix() && (keyed || !update) {
			return obj(receipt["result"]), nil
		}
	}
	if len(st.by[schedulePage]) > 0 {
		// Complete any earlier publication before starting another one.
		var deletes []store.Record
		pending := ""
		for id, page := range st.by[schedulePage] {
			k := str(page, "receipt")
			if k == "" || pending != "" && pending != k || str(st.get(scheduleReceipt, k), "job") != str(page, "job") {
				return nil, store.ErrInvalid
			}
			pending = k
			deletes = append(deletes, store.Record{Kind: schedulePage, ID: id})
		}
		var batch []store.Record
		size := 0
		for _, r := range raw {
			if r.Kind != "card" {
				continue
			}
			logical := st.old["card\x00"+r.ID]
			if bytes.Equal(logical.Data, r.Data) {
				continue // Already materialized, edited, or reviewed.
			}
			cost := len(logical.Data) + 4096
			if len(batch) == store.MaxChanges || size+cost > batchBytes {
				if err = write(batch, nil); err != nil {
					return nil, err
				}
				batch = nil
				size = 0
			}
			batch = append(batch, logical)
			size += cost
		}
		if len(batch) > 0 {
			if err = write(batch, nil); err != nil {
				return nil, err
			}
		}
		receipt := st.get(scheduleReceipt, pending)
		receipt["ttl"] = s.now().Add(importLifetime).Unix()
		b, e := json.Marshal(receipt)
		if e != nil {
			return nil, e
		}
		if err = write([]store.Record{{Kind: scheduleReceipt, ID: pending, Data: b}}, deletes); err != nil {
			return nil, err
		}
		if pending == key {
			return obj(receipt["result"]), nil
		}
		return nil, nil // Reload the new revision for this request.
	}
	c := *req
	c.s = st
	out, err := presetSave(&c, update)
	if err != nil {
		return nil, err
	}
	result := obj(out)
	puts, staged, err := prepareSchedule(st, key, fingerprint, result, &c)
	if err != nil {
		return nil, err
	}
	// Unkeyed PUT retries are naturally idempotent: if re-evaluation
	// produced only a receipt and no state change, save nothing.
	if !update || keyed || len(puts) > 1 {
		if err = write(puts, nil); err != nil {
			return nil, err
		}
	}
	if staged {
		return nil, nil // The next iteration materializes from the durable plan.
	}
	return result, nil
}
