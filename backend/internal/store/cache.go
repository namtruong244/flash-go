package store

import (
	"bytes"
	"encoding/json"
	"sync"
	"time"
)

const (
	maxCacheBytes   = 16 << 20
	maxCacheRecords = 32768
	warmLifetime    = 30 * time.Second
)

// Each warm Lambda environment retains at most one bounded snapshot. It is
// usable only after a strongly consistent read confirms the same partition
// revision. Never reuse it past a DynamoDB TTL, even if the TTL processor
// has not removed the item yet.
type warmCache struct {
	mu    sync.Mutex
	state *warmState
}

type warmState struct {
	partition
	user  string
	size  int
	until time.Time
}

func cost(sk string, r Record) int {
	return len(sk) + len(r.Data) + len(r.Kind) + len(r.ID) + 128
}

func (w *warmState) put(sk string, r Record, now time.Time) bool {
	if prev, ok := w.items[sk]; ok {
		w.size -= cost(sk, prev)
	} else if len(w.items) >= maxCacheRecords {
		return false
	}
	w.size += cost(sk, r)
	if w.size > maxCacheBytes {
		return false
	}
	var v struct{ TTL int64 }
	if err := json.Unmarshal(r.Data, &v); err != nil {
		return false
	}
	if v.TTL > 0 {
		exp := time.Unix(v.TTL, 0)
		if !exp.After(now) {
			return false
		}
		if exp.Before(w.until) {
			w.until = exp
		}
	}
	r.Data = bytes.Clone(r.Data)
	w.items[sk] = r
	return true
}

func (c *warmCache) fill(user string, version int64, rows []Record, now time.Time) {
	if len(rows) > maxCacheRecords {
		return
	}
	w := &warmState{
		partition: partition{version: version, items: make(map[string]Record, len(rows))},
		user:      user, until: now.Add(warmLifetime),
	}
	for _, r := range rows {
		sk, err := sortKey(r)
		if err != nil || !w.put(sk, r, now) {
			return
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	// Do not replace a newer snapshot after a concurrent commit.
	if c.state != nil && c.state.user == user && c.state.version > version {
		return
	}
	c.state = w
}

func (c *warmCache) read(user string, version int64, now time.Time) ([]Record, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	w := c.state
	if w == nil {
		return nil, false
	}
	if !now.Before(w.until) {
		c.state = nil
		return nil, false
	}
	if w.user != user || w.version != version {
		return nil, false
	}
	return orderedRecords(w.partition), true
}

func (c *warmCache) advance(user string, version int64, ops []change, now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	w := c.state
	if w == nil || w.user != user || w.version != version {
		return
	}
	if !now.Before(w.until) {
		c.state = nil
		return
	}
	for _, op := range ops {
		if op.remove {
			if previous, ok := w.items[op.sk]; ok {
				w.size -= cost(op.sk, previous)
				delete(w.items, op.sk)
			}
		} else if !w.put(op.sk, op.record, now) {
			c.state = nil
			return
		}
	}
	w.version++
}
