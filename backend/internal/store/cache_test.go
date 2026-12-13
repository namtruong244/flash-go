package store

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestCacheConsistency(t *testing.T) {
	now := time.Unix(2000000000, 0)
	var cache warmCache
	rows := []Record{record("profile", "me", "{}")}
	cache.fill("alice", 1, rows, now)
	rows[0].Data[0] = 'x'
	if _, ok := cache.read("bob", 1, now); ok {
		t.Fatal("cross-user hit")
	}
	if _, ok := cache.read("alice", 2, now); ok {
		t.Fatal("stale revision")
	}
	local, ok := cache.read("alice", 1, now)
	if !ok || len(local) != 1 || string(local[0].Data) != "{}" {
		t.Fatal("snapshot aliases input")
	}
	local[0].Data[0] = 'y'
	if next, _ := cache.read("alice", 1, now); string(next[0].Data) != "{}" {
		t.Fatal("snapshot aliases output")
	}
	ops, err := changes("alice", 1, []Record{record("deck", "A", "{}")}, []Record{record("profile", "me", "{}")})
	if err != nil {
		t.Fatal(err)
	}
	cache.advance("bob", 1, ops, now)
	if _, ok := cache.read("alice", 1, now); !ok {
		t.Fatal("other user changed snapshot")
	}
	cache.advance("alice", 1, ops, now)
	cache.fill("alice", 1, nil, now)
	next, ok := cache.read("alice", 2, now)
	if !ok || len(next) != 1 || next[0].ID != "A" {
		t.Fatal("write through or revision fence failed")
	}
	if _, ok := cache.read("alice", 2, now.Add(warmLifetime)); ok {
		t.Fatal("snapshot outlived deadline")
	}
}

func TestCacheBoundsAndExpiry(t *testing.T) {
	now := time.Unix(2000000000, 0)
	var cache warmCache
	cache.fill("alice", 1, []Record{record("device", "dev", `{"ttl":2000000001}`)}, now)
	if _, ok := cache.read("alice", 1, now); !ok {
		t.Fatal("not cached before TTL")
	}
	if _, ok := cache.read("alice", 1, now.Add(time.Second)); ok {
		t.Fatal("TTL was ignored")
	}
	cache.fill("alice", 1, []Record{record("device", "dev", `{"ttl":1999999999}`)}, now)
	if _, ok := cache.read("alice", 1, now); ok {
		t.Fatal("cached after TTL")
	}
	cache.fill("alice", 1, make([]Record, maxCacheRecords+1), now)
	if _, ok := cache.read("alice", 1, now); ok {
		t.Fatal("cached too many rows")
	}
	rows := make([]Record, 64)
	large := record("note", "", `{"data":"`+strings.Repeat("a", maxCacheBytes/len(rows))+`"}`)
	for i := range rows {
		rows[i] = large
		rows[i].ID = fmt.Sprint(i)
	}
	cache.fill("alice", 1, rows, now)
	if _, ok := cache.read("alice", 1, now); ok {
		t.Fatal("cached oversized partition")
	}
}
