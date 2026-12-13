//go:build !linux && !darwin && !freebsd

package store

import (
	"context"
	"errors"
	"os"
)

func lockFile(context.Context, *os.File, bool) error {
	return errors.New("local file storage needs Linux, macOS or FreeBSD; use DynamoDB Local on this host")
}
