package main

import (
	"context"
	"errors"
	"github.com/namtruong244/flash-go/backend/internal/store"
	"testing"
	"time"
)

type recordingRemover struct {
	called []string
	err    error
}

func (f *recordingRemover) Delete(_ context.Context, _ string, key string) error {
	f.called = append(f.called, key)
	return f.err
}
func TestMediaOrphanClaimAndRetry(t *testing.T) {
	ctx := context.Background()
	db := store.NewMemory()
	now := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)
	rec := []store.Record{
		{Kind: "media", ID: "old", Data: []byte(`{"objectKey":"old","createdAt":"2026-11-01T10:00:00Z","complete":true}`)},
		{Kind: "media", ID: "ref", Data: []byte(`{"objectKey":"ref","createdAt":"2026-11-01T10:00:00Z","complete":true}`)},
		{Kind: "media", ID: "fresh", Data: []byte(`{"objectKey":"fresh","createdAt":"2026-12-13T10:00:00Z","complete":true}`)},
		{Kind: "note", ID: "n1", Data: []byte(`{"fields":{"front":"hi","image":"ref"},"status":"trashed"}`)},
	}
	if e := db.Apply(ctx, "person", 0, rec, nil); e != nil {
		t.Fatal(e)
	}
	fake := &recordingRemover{err: errors.New("service unavailable")}
	if n, e := purgeMedia(ctx, db, fake, "person", now); n != 0 || e == nil {
		t.Fatalf("want retry, got %d %v", n, e)
	}
	rs, _, e := db.Load(ctx, "person")
	if e != nil {
		t.Fatal(e)
	}
	r, m := gcCandidate(rs, now)
	if r == nil || r.ID != "old" || m["gc"] != true || m["complete"] != false {
		t.Fatalf("not claimed: %v", m)
	}
	fake.err = nil
	if n, e := purgeMedia(ctx, db, fake, "person", now); n != 1 || e != nil {
		t.Fatalf("got %d %v", n, e)
	}
	if len(fake.called) != 2 || fake.called[0] != "old" || fake.called[1] != "old" {
		t.Fatalf("wrong objects: %v", fake.called)
	}
}
