package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

// Local file storage is an opt-in development convenience. Each subject owns a
// separate snapshot. Lock the stable sidecar file, never the data file whose
// inode changes on rename. Neither path is derived from a raw user-supplied name.
type fileRepository struct{ directory string }
type snapshot struct {
	Owner    string   `json:"partition"`
	Revision int64    `json:"revision"`
	Records  []Record `json:"records"`
}

func NewFile(directory string) (Repository, error) {
	if directory == "" || os.Getenv("AWS_LAMBDA_FUNCTION_NAME") != "" || os.Getenv("AWS_LAMBDA_RUNTIME_API") != "" {
		return nil, ErrInvalid
	}
	path, err := filepath.Abs(directory)
	if err != nil {
		return nil, err
	}
	if err = os.MkdirAll(path, 0700); err != nil {
		return nil, err
	}
	dir, err := privateDirectory(path)
	if err != nil {
		return nil, err
	}
	if err = dir.Close(); err != nil {
		return nil, err
	}
	return &fileRepository{directory: path}, nil
}

func privateDirectory(path string) (*os.Root, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() || info.Mode().Perm()&0077 != 0 {
		return nil, errors.New("local data directory must be private (0700) and not a symlink")
	}
	return os.OpenRoot(path)
}

func checkFile(dir *os.Root, name string) error {
	info, err := dir.Lstat(name)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm() != 0600 {
		return errors.New("local data and lock files must be regular files with mode 0600")
	}
	return nil
}

func (f *fileRepository) withSnapshot(ctx context.Context, user string, write bool, use func(*memory) error) error {
	if !validUser(user) {
		return ErrInvalid
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	owner := fmt.Sprintf("%x", sha256.Sum256([]byte(user)))
	name, lock := owner+".json", owner+".lock"
	dir, err := privateDirectory(f.directory)
	if err != nil {
		return err
	}
	defer dir.Close()
	if err = checkFile(dir, lock); err != nil {
		return err
	}
	handle, err := dir.OpenFile(lock, os.O_RDWR|os.O_CREATE, 0600)
	if err != nil {
		return err
	}
	defer handle.Close() // Releases the advisory lock, including on failure.
	if err = lockFile(ctx, handle, write); err != nil {
		return err
	}
	if err = checkFile(dir, name); err != nil {
		return err
	}

	m := &memory{users: make(map[string]partition)}
	raw, err := dir.ReadFile(name)
	if err == nil {
		var snap snapshot
		if json.Unmarshal(raw, &snap) != nil || snap.Owner != owner || snap.Revision <= 0 || snap.Records == nil {
			return ErrInvalid
		}
		if err = m.Apply(ctx, user, 0, snap.Records, nil); err != nil {
			return err
		}
		p := m.users[user]
		p.version = snap.Revision
		m.users[user] = p
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err = use(m); err != nil || !write {
		return err
	}
	rows, version, err := m.Load(ctx, user)
	if err != nil {
		return err
	}
	return saveSnapshot(ctx, dir, name, snapshot{Owner: owner, Revision: version, Records: rows})
}

func saveSnapshot(ctx context.Context, dir *os.Root, name string, snap snapshot) error {
	var suffix [12]byte
	if _, err := io.ReadFull(rand.Reader, suffix[:]); err != nil {
		return err
	}
	temp := name + "." + hex.EncodeToString(suffix[:]) + ".tmp"
	out, err := dir.OpenFile(temp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer dir.Remove(temp)
	if err = json.NewEncoder(out).Encode(snap); err == nil {
		err = out.Sync()
	}
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	parent, err := dir.Open(".")
	if err != nil {
		return err
	}
	defer parent.Close()
	if err = dir.Rename(temp, name); err != nil {
		return err
	}
	return parent.Sync()
}

func (f *fileRepository) Load(ctx context.Context, user string) (rows []Record, version int64, err error) {
	err = f.withSnapshot(ctx, user, false, func(m *memory) error {
		var e error
		rows, version, e = m.Load(ctx, user)
		return e
	})
	return
}

func (f *fileRepository) Apply(ctx context.Context, user string, version int64, puts, deletes []Record) error {
	return f.withSnapshot(ctx, user, true, func(m *memory) error { return m.Apply(ctx, user, version, puts, deletes) })
}
