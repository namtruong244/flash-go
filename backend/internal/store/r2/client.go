// Package r2 stages direct uploads in a private bucket. A browser can replay
// its short-lived PUT but cannot alter an already published, immutable object.
// Exports never enter the public media bucket.
package r2

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/aws/signer/v4"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/smithy-go"
	"github.com/namtruong244/flash-go/backend/internal/media"
)

const expiry = 5 * time.Minute

var (
	accountPattern = regexp.MustCompile("^[a-fA-F0-9]{32}$")
	bucketPattern  = regexp.MustCompile("^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$")
	idPattern      = regexp.MustCompile("^[A-Za-z0-9_-]{1,128}$")
	objectPattern  = regexp.MustCompile("^[A-Za-z0-9_-]{1,128}[.](jpg|png|gif|webp|mp3|wav|ogg|webm|m4a)$")
	ErrInvalid     = errors.New("invalid R2 configuration or object parameters")
)

type Client struct {
	client                             *s3.Client
	credentials                        aws.CredentialsProvider
	endpoint, bucket, private, baseURL string
}

type Upload struct {
	UploadURL string    `json:"uploadUrl"`
	PublicURL string    `json:"publicUrl"`
	Key       string    `json:"-"`
	ExpiresAt time.Time `json:"expiresAt"`
}

func New(accountID, accessKey, secretKey, bucket, mediaBaseURL string) (*Client, error) {
	private := os.Getenv("R2_PRIVATE_BUCKET")
	if private == "" {
		private = bucket + "-private"
	}
	u, err := url.Parse(mediaBaseURL)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" ||
		!accountPattern.MatchString(accountID) || !bucketPattern.MatchString(bucket) || !bucketPattern.MatchString(private) ||
		private == bucket || accessKey == "" || secretKey == "" {
		return nil, ErrInvalid
	}
	endpoint := "https://" + accountID + ".r2.cloudflarestorage.com"
	provider := credentials.NewStaticCredentialsProvider(accessKey, secretKey, "")
	db := s3.New(s3.Options{
		Region: "auto", BaseEndpoint: &endpoint, UsePathStyle: true,
		Credentials: provider, RequestChecksumCalculation: aws.RequestChecksumCalculationWhenRequired,
		ResponseChecksumValidation: aws.ResponseChecksumValidationWhenRequired,
	})
	return &Client{client: db, credentials: provider, endpoint: endpoint, bucket: bucket, private: private, baseURL: strings.TrimRight(mediaBaseURL, "/")}, nil
}

func userHash(user string) string {
	digest := sha256.Sum256([]byte(user))
	return hex.EncodeToString(digest[:])
}

func mediaKey(user, id, mime string) (string, error) {
	ext := media.Ext(mime)
	if user == "" || !idPattern.MatchString(id) || ext == "" {
		return "", ErrInvalid
	}
	return "u/" + userHash(user) + "/" + id + "." + ext, nil
}

func owns(user, key string) bool {
	rest, ok := strings.CutPrefix(key, "u/"+userHash(user)+"/")
	return ok && user != "" && objectPattern.MatchString(rest)
}

func staging(key string) string { return "pending/" + strings.TrimPrefix(key, "u/") }

// Presign binds both content headers to the signature, not just the object
// name. Browser clients must send a File/Blob of the declared size and type.
// Signing the HTTP request directly avoids the nil-body PUT middleware
// stripping Content-Type on some releases of the AWS SDK.
func (c *Client) Presign(ctx context.Context, user, id, mime string, size int64) (Upload, error) {
	key, err := mediaKey(user, id, mime)
	if err != nil || size < 1 || size > media.MaxBytes {
		return Upload{}, ErrInvalid
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, c.endpoint+"/"+c.private+"/"+staging(key)+"?X-Amz-Expires=300", nil)
	if err != nil {
		return Upload{}, err
	}
	req.ContentLength = size
	req.Header.Set("Content-Type", mime)
	creds, err := c.credentials.Retrieve(ctx)
	if err != nil {
		return Upload{}, err
	}
	now := time.Now().UTC().Truncate(time.Second)
	signed, _, err := v4.NewSigner().PresignHTTP(ctx, creds, req, "UNSIGNED-PAYLOAD", "s3", "auto", now)
	if err != nil {
		return Upload{}, err
	}
	return Upload{UploadURL: signed, Key: key, PublicURL: c.baseURL + "/" + key, ExpiresAt: now.Add(expiry)}, nil
}

func (c *Client) fetch(ctx context.Context, bucket, key string) ([]byte, string, error) {
	out, err := c.client.GetObject(ctx, &s3.GetObjectInput{Bucket: &bucket, Key: &key})
	if err != nil {
		return nil, "", err
	}
	defer out.Body.Close()
	if aws.ToInt64(out.ContentLength) > media.MaxBytes {
		return nil, "", ErrInvalid
	}
	data, err := io.ReadAll(io.LimitReader(out.Body, media.MaxBytes+1))
	if err != nil {
		return nil, "", err
	}
	if len(data) < 1 || len(data) > media.MaxBytes {
		return nil, "", ErrInvalid
	}
	return data, aws.ToString(out.ContentType), nil
}

func (c *Client) Complete(ctx context.Context, user, id, mime string, size int64) error {
	key, err := mediaKey(user, id, mime)
	if err != nil || size < 1 || size > media.MaxBytes {
		return ErrInvalid
	}
	pending := staging(key)
	data, contentType, err := c.fetch(ctx, c.private, pending)
	if err != nil {
		return err
	}
	if contentType != mime || int64(len(data)) != size {
		return ErrInvalid
	}
	if _, _, err := c.Put(ctx, user, id, mime, data); err != nil {
		return err
	}
	// Defer cleanup to the private bucket lifecycle. If the enclosing
	// DynamoDB transaction conflicts, a second completion can safely retry.
	return nil
}

func (c *Client) Put(ctx context.Context, user, id, mime string, data []byte) (key, publicURL string, err error) {
	key, err = mediaKey(user, id, mime)
	if err != nil {
		return "", "", err
	}
	if err = media.Check(data, mime); err != nil {
		return "", "", err
	}
	_, err = c.client.PutObject(ctx, &s3.PutObjectInput{
		Bucket: &c.bucket, Key: &key, ContentType: &mime, Body: bytes.NewReader(data),
		CacheControl: aws.String("public, max-age=31536000, immutable"), IfNoneMatch: aws.String("*"),
	})
	var apiErr smithy.APIError
	if errors.As(err, &apiErr) && apiErr.ErrorCode() == "PreconditionFailed" {
		// A retried completion may have already stored exactly these bytes.
		original, typ, readErr := c.fetch(ctx, c.bucket, key)
		if readErr == nil && typ == mime && bytes.Equal(original, data) {
			err = nil
		}
	}
	if err != nil {
		return "", "", err
	}
	return key, c.baseURL + "/" + key, nil
}

func (c *Client) Get(ctx context.Context, user, key string) ([]byte, error) {
	if !owns(user, key) {
		return nil, ErrInvalid
	}
	data, _, err := c.fetch(ctx, c.bucket, key)
	return data, err
}

func (c *Client) Delete(ctx context.Context, user, key string) error {
	if !owns(user, key) {
		return ErrInvalid
	}
	_, err := c.client.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: &c.bucket, Key: &key})
	return err
}
