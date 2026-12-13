package r2

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"mime"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
)

const partSize = 8 << 20

// Export keeps peak memory bounded even for multi-gigabyte ZIP archives.
// Incomplete uploads are explicitly aborted; the bucket lifecycle removes
// completed objects after a day. A signed URL is valid for five minutes.
func (c *Client) Export(ctx context.Context, user, filename string, r io.Reader) (string, time.Time, error) {
	if user == "" || r == nil || !utf8.ValidString(filename) || len(filename) > 255 || strings.IndexFunc(filename, unicode.IsControl) >= 0 || strings.ContainsAny(filename, "/\\") {
		return "", time.Time{}, ErrInvalid
	}
	ext, typ := ".zip", "application/zip"
	if strings.HasSuffix(filename, ".csv") {
		ext, typ = ".csv", "text/csv; charset=utf-8"
	} else if !strings.HasSuffix(filename, ".zip") {
		return "", time.Time{}, ErrInvalid
	}
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		return "", time.Time{}, err
	}
	key := "exports/" + userHash(user) + "/" + hex.EncodeToString(id[:]) + ext
	disposition := mime.FormatMediaType("attachment", map[string]string{"filename": filename})
	if err := c.upload(ctx, key, typ, disposition, r); err != nil {
		return "", time.Time{}, err
	}
	until := time.Now().UTC().Truncate(time.Second).Add(expiry)
	presigned, err := s3.NewPresignClient(c.client).PresignGetObject(ctx, &s3.GetObjectInput{Bucket: &c.private, Key: &key}, s3.WithPresignExpires(expiry))
	if err != nil {
		return "", time.Time{}, err
	}
	return presigned.URL, until, nil
}

func (c *Client) upload(ctx context.Context, key, typ, disposition string, r io.Reader) error {
	buf := make([]byte, partSize)
	n, err := io.ReadFull(r, buf)
	if errors.Is(err, io.ErrUnexpectedEOF) {
		_, err = c.client.PutObject(ctx, &s3.PutObjectInput{Bucket: &c.private, Key: &key, Body: bytes.NewReader(buf[:n]), ContentType: &typ, ContentDisposition: &disposition, CacheControl: aws.String("private, no-store")})
		return err
	}
	if err != nil {
		return err
	}
	start, err := c.client.CreateMultipartUpload(ctx, &s3.CreateMultipartUploadInput{Bucket: &c.private, Key: &key, ContentType: &typ, ContentDisposition: &disposition, CacheControl: aws.String("private, no-store")})
	if err != nil {
		return err
	}
	done := false
	defer func() {
		if done {
			return
		}
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		_, _ = c.client.AbortMultipartUpload(cleanup, &s3.AbortMultipartUploadInput{Bucket: &c.private, Key: &key, UploadId: start.UploadId})
	}()
	var parts []types.CompletedPart
	for n > 0 {
		if len(parts) >= 10000 {
			return ErrInvalid
		}
		idx := int32(len(parts) + 1)
		out, err := c.client.UploadPart(ctx, &s3.UploadPartInput{Bucket: &c.private, Key: &key, PartNumber: &idx, UploadId: start.UploadId, Body: bytes.NewReader(buf[:n])})
		if err != nil {
			return err
		}
		parts = append(parts, types.CompletedPart{ETag: out.ETag, PartNumber: &idx})
		if n < partSize {
			break
		}
		n, err = io.ReadFull(r, buf)
		if err != nil && err != io.EOF && err != io.ErrUnexpectedEOF {
			return err
		}
	}
	_, err = c.client.CompleteMultipartUpload(ctx, &s3.CompleteMultipartUploadInput{
		Bucket: &c.private, Key: &key, UploadId: start.UploadId, MultipartUpload: &types.CompletedMultipartUpload{Parts: parts},
	})
	done = err == nil
	return err
}
