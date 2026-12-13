package r2

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/s3"
)

type fakeHTTP func(*http.Request) (*http.Response, error)

func (f fakeHTTP) Do(req *http.Request) (*http.Response, error) { return f(req) }
func response(code int, body string) *http.Response {
	return &http.Response{
		StatusCode: code, Status: fmt.Sprintf("%d %s", code, http.StatusText(code)),
		Header: make(http.Header), ContentLength: int64(len(body)),
		Body: io.NopCloser(strings.NewReader(body)),
	}
}

func testClient(t *testing.T, fn fakeHTTP) *Client {
	t.Helper()
	t.Setenv("R2_PRIVATE_BUCKET", "")
	c, e := New(strings.Repeat("a", 32), "dummy", "for-test-only", "test-media", "https://media.example.test")
	if e != nil {
		t.Fatal(e)
	}
	opt := c.client.Options()
	opt.HTTPClient = fn
	c.client = s3.New(opt)
	return c
}

func TestPresign(t *testing.T) {
	ctx := context.Background()
	c := testClient(t, func(r *http.Request) (*http.Response, error) {
		t.Fatal("presign should not contact R2")
		return nil, nil
	})
	u, err := c.Presign(ctx, "abc", "id", "image/png", 2000)
	if err != nil {
		t.Fatal(err)
	}
	parsed, e := url.Parse(u.UploadURL)
	if e != nil {
		t.Fatal(e)
	}
	q := parsed.Query()
	if !strings.HasPrefix(parsed.Path, "/test-media-private/pending/") || q.Get("X-Amz-Expires") != "300" ||
		q.Get("X-Amz-SignedHeaders") != "content-length;content-type;host" || q.Get("X-Amz-Signature") == "" ||
		strings.Contains(u.UploadURL, "for-test-only") || !strings.HasPrefix(u.PublicURL, "https://media.example.test/u/") || time.Until(u.ExpiresAt) > 5*time.Minute {
		t.Fatal("PUT signature must enforce content type and size and expire in five minutes")
	}
	if b, e := json.Marshal(u); e != nil || bytes.Contains(b, []byte(`"Key"`)) {
		t.Fatal("private storage state should not reach API")
	}
	for _, size := range []int64{-1, 0, 5<<20 + 1} {
		if _, err := c.Presign(ctx, "abc", "id", "image/png", size); !errors.Is(err, ErrInvalid) {
			t.Fatalf("size %d", size)
		}
	}
	if _, err := c.Presign(ctx, "abc", "id", "text/html", 100); !errors.Is(err, ErrInvalid) {
		t.Fatal("arbitrary MIME accepted")
	}
	if _, err := c.Get(ctx, "another", u.Key); !errors.Is(err, ErrInvalid) {
		t.Fatal("cross-tenant fetch")
	}
	if err := c.Delete(ctx, "abc", u.Key+"/../bad"); !errors.Is(err, ErrInvalid) {
		t.Fatal("key must not be a path")
	}
	t.Setenv("R2_PRIVATE_BUCKET", "test-media")
	if _, err := New(strings.Repeat("a", 32), "dummy", "for-test-only", "test-media", "https://media.example.test"); !errors.Is(err, ErrInvalid) {
		t.Fatal("private and public buckets cannot coincide")
	}
}

func TestCompleteValidatesBeforePromotion(t *testing.T) {
	pending := "not audio"
	stored := ""
	privateGETs := 0
	c := testClient(t, func(r *http.Request) (*http.Response, error) {
		path := r.URL.Path
		switch {
		case r.Method == http.MethodGet && strings.HasPrefix(path, "/test-media-private/pending/"):
			privateGETs++
			out := response(200, pending)
			out.Header.Set("Content-Type", "audio/mpeg")
			return out, nil
		case r.Method == http.MethodPut && strings.HasPrefix(path, "/test-media/u/"):
			if r.Header.Get("If-None-Match") != "*" || !strings.Contains(r.Header.Get("Cache-Control"), "immutable") {
				t.Fatal("public key reused without precondition")
			}
			if stored != "" {
				return response(412, "<Error><Code>PreconditionFailed</Code></Error>"), nil
			}
			b, err := io.ReadAll(r.Body)
			stored = string(b)
			return response(200, ""), err
		case r.Method == http.MethodGet && strings.HasPrefix(path, "/test-media/u/"):
			out := response(200, stored)
			out.Header.Set("Content-Type", "audio/mpeg")
			return out, nil
		default:
			t.Fatal(r.Method, path)
			return nil, nil
		}
	})
	complete := func(size int64) error { return c.Complete(context.Background(), "subject", "A1", "audio/mpeg", size) }
	if err := complete(int64(len(pending))); err == nil || stored != "" {
		t.Fatal("invalid bytes promoted")
	}
	pending = "ID3\x04hello world"
	if err := complete(1); err == nil || stored != "" {
		t.Fatal("invalid length promoted")
	}
	for range 2 {
		if err := complete(int64(len(pending))); err != nil || stored != pending {
			t.Fatal("completion must be retryable", err)
		}
	}
	pending = "ID3\x04other bytes"
	if err := complete(int64(len(pending))); err == nil || stored == pending || privateGETs != 5 {
		t.Fatal("replay must not modify committed object")
	}
}

func TestExportLifetimeAndPrivacy(t *testing.T) {
	content := "Word,Meaning\ncat,neko\n"
	writes := 0
	c := testClient(t, func(r *http.Request) (*http.Response, error) {
		writes++
		if r.Method != "PUT" || !strings.HasPrefix(r.URL.Path, "/test-media-private/exports/") ||
			!strings.HasPrefix(r.Header.Get("Content-Disposition"), "attachment") ||
			r.Header.Get("Cache-Control") != "private, no-store" {
			t.Fatal("unexpected public or cacheable export")
		}
		b, e := io.ReadAll(r.Body)
		if e != nil || string(b) != content {
			t.Fatal("corrupt upload")
		}
		return response(200, ""), nil
	})
	signed, expires, err := c.Export(context.Background(), "alice", "dữ liệu.csv", strings.NewReader(content))
	if err != nil {
		t.Fatal(err)
	}
	u, e := url.Parse(signed)
	if e != nil || !strings.HasPrefix(u.Path, "/test-media-private/exports/") || u.Query().Get("X-Amz-Expires") != "300" || time.Until(expires) > 5*time.Minute || writes != 1 {
		t.Fatal("bad export URL or lifetime")
	}
}

func TestMultipartCompletionAndAbort(t *testing.T) {
	for _, fail := range []bool{false, true} {
		var calls []string
		c := testClient(t, func(r *http.Request) (*http.Response, error) {
			q := r.URL.Query()
			if !strings.HasPrefix(r.URL.Path, "/test-media-private/exports/") {
				t.Fatal("private export destination required")
			}
			switch {
			case r.Method == "POST" && q.Has("uploads"):
				calls = append(calls, "start")
				return response(200, "<InitiateMultipartUploadResult><UploadId>A</UploadId></InitiateMultipartUploadResult>"), nil
			case r.Method == "PUT" && q.Get("uploadId") == "A":
				calls = append(calls, q.Get("partNumber"))
				res := response(200, "")
				res.Header.Set("ETag", "part-"+q.Get("partNumber"))
				return res, nil
			case r.Method == "POST" && q.Get("uploadId") == "A":
				calls = append(calls, "finish")
				return response(200, "<CompleteMultipartUploadResult></CompleteMultipartUploadResult>"), nil
			case r.Method == "DELETE" && q.Get("uploadId") == "A":
				calls = append(calls, "abort")
				return response(204, ""), nil
			default:
				t.Fatal(r.Method, q.Get("uploadId"))
				return nil, nil
			}
		})
		var end io.Reader = strings.NewReader("end")
		failure := errors.New("local export failed")
		if fail {
			end = iotest.ErrReader(failure)
		}
		_, _, err := c.Export(context.Background(), "user", "deck.zip", io.MultiReader(bytes.NewReader(make([]byte, partSize)), end))
		if fail {
			if !errors.Is(err, failure) || strings.Join(calls, "/") != "start/1/abort" {
				t.Fatal(err, calls)
			}
		} else if err != nil || strings.Join(calls, "/") != "start/1/2/finish" {
			t.Fatal(err, calls)
		}
	}
}
