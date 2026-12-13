package main

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/namtruong244/flash-go/backend/internal/store"
)

type objectRemover interface {
	Delete(context.Context, string, string) error
}

func gcCandidate(rs []store.Record, now time.Time) (*store.Record, map[string]any) {
	referenced := map[string]bool{}
	ref := func(v any) {
		if id, ok := v.(string); ok && id != "" {
			referenced[id] = true
		}
	}
	for _, r := range rs {
		var m map[string]any
		if json.Unmarshal(r.Data, &m) != nil {
			continue
		}
		switch r.Kind {
		case "profile":
			ref(m["avatarMediaId"])
		case "deck":
			ref(m["coverMediaId"])
		case "note":
			if f, ok := m["fields"].(map[string]any); ok {
				for _, v := range f {
					ref(v)
				}
			}
			if f, ok := m["occlusionConfig"].(map[string]any); ok {
				ref(f["imageMediaId"])
			}
			if ids, ok := m["mediaIds"].([]any); ok {
				for _, v := range ids {
					ref(v)
				}
			}
		}
	}
	for _, r := range rs {
		if r.Kind != "media" || referenced[r.ID] {
			continue
		}
		var v map[string]any
		if json.Unmarshal(r.Data, &v) != nil {
			continue
		}
		created, _ := v["createdAt"].(string)
		t, e := time.Parse(time.RFC3339Nano, created)
		completed, _ := v["complete"].(bool)
		claimed, _ := v["gc"].(bool)
		key, _ := v["objectKey"].(string)
		if key != "" && e == nil && !t.After(now.AddDate(0, 0, -7)) && (completed || claimed) {
			return &r, v
		}
	}
	return nil, nil
}

func purgeMedia(ctx context.Context, db store.Repository, rm objectRemover, user string, now time.Time) (int, error) {
	removed := 0
	for attempt := 0; attempt < 50; attempt++ {
		rs, ver, e := db.Load(ctx, user)
		if e != nil {
			return removed, e
		}
		r, meta := gcCandidate(rs, now)
		if r == nil {
			return removed, nil
		}
		claimed, _ := meta["gc"].(bool)
		if !claimed {
			// Commit the eligibility decision against the same tenant revision.
			// complete=false prevents creating a new reference after this commit.
			meta["gc"] = true
			meta["complete"] = false
			r.Data, e = json.Marshal(meta)
			if e != nil {
				return removed, e
			}
			e = db.Apply(ctx, user, ver, []store.Record{*r}, nil)
			if errors.Is(e, store.ErrConflict) {
				continue
			}
			if e != nil {
				return removed, e
			}
			ver++
		}
		key, _ := meta["objectKey"].(string)
		if e = rm.Delete(ctx, user, key); e != nil {
			return removed, e
		}
		e = db.Apply(ctx, user, ver, nil, []store.Record{*r})
		if errors.Is(e, store.ErrConflict) {
			continue
		}
		if e != nil {
			return removed, e
		}
		removed++
	}
	return removed, nil
}
