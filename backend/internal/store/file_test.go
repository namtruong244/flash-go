//go:build linux || darwin || freebsd

package store

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestFileReuse(t *testing.T) {
	ctx := context.Background()
	dir := filepath.Join(t.TempDir(), "flash-go")
	repo, err := NewFile(dir)
	if err != nil {
		t.Fatal(err)
	}
	exercise(t, repo)
	if err = repo.Apply(ctx, "alice", 0, []Record{record("deck", "one", `{"name":"private"}`)}, nil); err != nil {
		t.Fatal(err)
	}
	other, err := NewFile(dir)
	if err != nil {
		t.Fatal(err)
	}
	rows, v, err := other.Load(ctx, "alice")
	if err != nil || len(rows) != 1 || v != 1 || rows[0].ID != "one" {
		t.Fatal(rows, v, err)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		fi, err := entry.Info()
		if err != nil || !fi.Mode().IsRegular() || fi.Mode().Perm() != 0600 || strings.Contains(fi.Name(), "alice") || strings.HasSuffix(fi.Name(), ".tmp") {
			t.Fatal("unexpected file", fi, err)
		}
	}
	t.Setenv("AWS_LAMBDA_FUNCTION_NAME", "test")
	if _, err = NewFile(dir); err == nil {
		t.Fatal("file repo must not run on Lambda")
	}
}

func TestFileConflict(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "db")
	first, err := NewFile(dir)
	if err != nil {
		t.Fatal(err)
	}
	second, err := NewFile(dir)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	var wg sync.WaitGroup
	result := make(chan error, 2)
	for i, repo := range []Repository{first, second} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			result <- repo.Apply(ctx, "alice", 0, []Record{record("deck", fmt.Sprint(i), "{}")}, nil)
		}()
	}
	wg.Wait()
	e1, e2 := <-result, <-result
	if !(e1 == nil && errors.Is(e2, ErrConflict) || e2 == nil && errors.Is(e1, ErrConflict)) {
		t.Fatal(e1, e2)
	}
	files, err := filepath.Glob(filepath.Join(dir, "*.lock"))
	if err != nil || len(files) != 1 {
		t.Fatal(files, err)
	}
	lock, err := os.OpenFile(files[0], os.O_RDWR, 0600)
	if err != nil {
		t.Fatal(err)
	}
	defer lock.Close()
	if err = lockFile(ctx, lock, true); err != nil {
		t.Fatal(err)
	}
	timeout, cancel := context.WithTimeout(ctx, 20*time.Millisecond)
	defer cancel()
	if _, _, err = second.Load(timeout, "alice"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("lock cancellation", err)
	}
}

func TestFileCorruptionAndUnsafePermissions(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "db")
	repo, err := NewFile(dir)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err = repo.Apply(ctx, "alice", 0, []Record{record("profile", "me", "{}")}, nil); err != nil {
		t.Fatal(err)
	}
	files, err := filepath.Glob(filepath.Join(dir, "*.json"))
	if err != nil || len(files) != 1 {
		t.Fatal(files, err)
	}
	if err = os.WriteFile(files[0], []byte("{"), 0600); err != nil {
		t.Fatal(err)
	}
	if err = repo.Apply(ctx, "alice", 0, nil, nil); !errors.Is(err, ErrInvalid) {
		t.Fatal("corrupt snapshot overwritten", err)
	}
	if err = os.Chmod(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if _, err = NewFile(dir); err == nil {
		t.Fatal("shared directory accepted")
	}
}
