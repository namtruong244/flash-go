// Package store persists a collection of records in a single authenticated
// user's partition. An Apply operation either commits the entire change set
// against the version returned by Load, or does not change the collection.
package store

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"math"
	"sort"
	"sync"
)

var (
	ErrConflict = errors.New("store: revision changed or event already recorded")
	ErrInvalid  = errors.New("store: invalid record, user or revision")
	ErrTooLarge = errors.New("store: too many changes or bytes for one DynamoDB transaction")
)

type Record struct {
	Kind, ID string
	Data     json.RawMessage
}

type Repository interface {
	Load(ctx context.Context, user string) (records []Record, version int64, err error)
	// Deletes need only Kind and ID; for ReviewLog use the compound ID
	// reviewedAt#eventID or supply the original Data too. Never retry stale
	// writes blindly: reload and redo application-level checks on ErrConflict.
	Apply(ctx context.Context, user string, version int64, puts, deletes []Record) error
}

type change struct {
	record Record
	sk     string
	remove bool
}

func changes(user string, version int64, puts, deletes []Record) ([]change, error) {
	if !validUser(user) || version < 0 || version == math.MaxInt64 {
		return nil, ErrInvalid
	}
	ops := make([]change, 0, len(puts)+len(deletes))
	seen := make(map[string]bool, cap(ops))
	for i, items := range [][]Record{puts, deletes} {
		for _, r := range items {
			sk, err := sortKey(r)
			if err != nil || seen[sk] || i == 0 && (!json.Valid(r.Data) || !bytes.HasPrefix(bytes.TrimSpace(r.Data), []byte("{"))) {
				return nil, ErrInvalid
			}
			seen[sk] = true
			r.Data = bytes.Clone(r.Data)
			ops = append(ops, change{record: r, sk: sk, remove: i == 1})
		}
	}
	return ops, nil
}

type partition struct {
	version int64
	items   map[string]Record
}

type memory struct {
	mu    sync.RWMutex
	users map[string]partition
}

func NewMemory() Repository {
	return &memory{users: make(map[string]partition)}
}

func (m *memory) Load(ctx context.Context, user string) ([]Record, int64, error) {
	if !validUser(user) {
		return nil, 0, ErrInvalid
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	if err := ctx.Err(); err != nil {
		return nil, 0, err
	}
	p := m.users[user]
	return orderedRecords(p), p.version, nil
}

func orderedRecords(p partition) []Record {
	keys := make([]string, 0, len(p.items))
	for k := range p.items {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	out := make([]Record, 0, len(keys))
	for _, k := range keys {
		r := p.items[k]
		r.Data = bytes.Clone(r.Data)
		out = append(out, r)
	}
	return out
}

func (m *memory) Apply(ctx context.Context, user string, version int64, puts, deletes []Record) error {
	ops, err := changes(user, version, puts, deletes)
	if err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	p := m.users[user]
	if p.version != version {
		return ErrConflict
	}
	for _, op := range ops {
		if !op.remove && isGuard(op.sk) {
			if _, ok := p.items[op.sk]; ok {
				return ErrConflict
			}
		}
	}
	if p.items == nil {
		p.items = make(map[string]Record)
	}
	for _, op := range ops {
		if op.remove {
			delete(p.items, op.sk)
		} else {
			p.items[op.sk] = op.record
		}
	}
	p.version++
	m.users[user] = p
	return nil
}
