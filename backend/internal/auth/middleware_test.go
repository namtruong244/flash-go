package auth

import (
	"bytes"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func response(body any) *http.Response {
	b, err := json.Marshal(body)
	if err != nil {
		panic(err)
	}
	return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(b))}
}

func configForTest() Config {
	return Config{Region: "ap-southeast-1", UserPoolID: "ap-southeast-1_pool", ClientID: "appclient", Domain: "login.example.invalid", OriginVerify: "testing", Lambda: true, AllowedEmails: "learner@example.com"}
}

func TestDevAuthScope(t *testing.T) {
	t.Setenv("AWS_LAMBDA_RUNTIME_API", "")
	t.Setenv("AWS_LAMBDA_FUNCTION_NAME", "")
	t.Setenv("ORIGIN_VERIFY", "")
	t.Setenv("COGNITO_EMAIL_OTP", "")
	t.Setenv("FLASH_GO_DEV_AUTH", "1")
	v, err := NewFromEnv(false)
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("GET", "http://localhost/v1/me", nil)
	r.Header.Set("Authorization", "Bearer dev")
	r.RemoteAddr = "127.0.0.1:456"
	if who, err := v.Verify(r); err != nil || who.UserID != "dev" {
		t.Fatal("local signed-in developer not accepted")
	}
	r.RemoteAddr = "198.51.100.21:111"
	if _, err := v.Verify(r); err == nil {
		t.Fatal("remote dev request accepted")
	}
	t.Setenv("ORIGIN_VERIFY", "testing")
	if _, err := NewFromEnv(true); err == nil {
		t.Fatal("Lambda accepted dev configuration")
	}
	t.Setenv("AWS_LAMBDA_RUNTIME_API", "127.0.0.1:1234")
	if _, err := NewFromEnv(false); err == nil {
		t.Fatal("Lambda runtime accepted dev configuration")
	}
}

func TestConfigAndOrigin(t *testing.T) {
	for _, cfg := range []Config{
		{}, {Lambda: true}, {Lambda: true, DevAuth: true, OriginVerify: "x"},
		{ClientID: "app", UserPoolID: "cross.example.invalid/pool"},
		{ClientID: "app", UserPoolID: "ap-southeast-1_pool", Region: "us-east-1"},
		{ClientID: "app", UserPoolID: "ap-southeast-1_pool", Domain: "http://issuer.example.invalid"},
	} {
		if _, err := New(cfg); err == nil {
			t.Errorf("Accepted invalid config: %+v", cfg)
		}
	}
	v, err := New(configForTest())
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("GET", "/v1/me", nil)
	for _, values := range [][]string{nil, {"bad"}, {"testing", "testing"}} {
		r.Header["X-Origin-Verify"] = values
		if _, err := v.Verify(r); !errors.Is(err, ErrOrigin) {
			t.Errorf("expected origin denial, got %v", err)
		}
	}
	r.Header.Set("X-Origin-Verify", "testing")
	for _, values := range [][]string{nil, {"Bearer dev"}, {"Bearer dev", "Bearer dev"}, {"Basic test"}} {
		r.Header["Authorization"] = values
		if _, err := v.Verify(r); !errors.Is(err, ErrUnauthorized) {
			t.Errorf("expected auth denial, got %v", err)
		}
	}
}

// All tokens and keys in this test are created locally for a synthetic pool.
// The transport never allows an actual network request.
func TestCognitoVerification(t *testing.T) {
	v, err := New(configForTest())
	if err != nil {
		t.Fatal(err)
	}
	signingKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	var jwksCalls, userCalls atomic.Int32
	kid := "signing-key"
	v.http.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
		switch r.URL.String() {
		case v.issuer + "/.well-known/jwks.json":
			jwksCalls.Add(1)
			if r.Header.Get("Authorization") != "" {
				t.Error("authorization header forwarded to JWKS")
			}
			return response(map[string]any{"keys": []map[string]string{{
				"kid": kid, "kty": "RSA", "alg": "RS256", "use": "sig",
				"n": base64.RawURLEncoding.EncodeToString(signingKey.N.Bytes()),
				"e": base64.RawURLEncoding.EncodeToString(big.NewInt(int64(signingKey.E)).Bytes()),
			}}}), nil
		case "https://login.example.invalid/oauth2/userInfo":
			userCalls.Add(1)
			if r.Header.Get("Authorization") == "" {
				t.Error("missing access token")
			}
			return response(map[string]any{"sub": "teacher", "email_verified": "true", "email": "LEARNER@example.com"}), nil
		default:
			t.Errorf("unexpected URL: %s", r.URL)
			return nil, ErrUnauthorized
		}
	})
	req := func(overrides jwt.MapClaims) *http.Request {
		claims := jwt.MapClaims{
			"sub": "teacher", "iss": v.issuer, "token_use": "access", "origin_jti": "family-id",
			"client_id": "appclient", "scope": "openid email", "exp": time.Now().Add(time.Hour).Unix(),
		}
		for k, val := range overrides {
			if val == nil {
				delete(claims, k)
			} else {
				claims[k] = val
			}
		}
		tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
		tok.Header["kid"] = kid
		raw, err := tok.SignedString(signingKey)
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest("GET", "/v1/me", nil)
		r.Header.Set("X-Origin-Verify", "testing")
		r.Header.Set("Authorization", "Bearer "+raw)
		return r
	}
	positive := req(nil)
	for range 2 {
		who, err := v.Verify(positive)
		if err != nil || who.UserID != "teacher" || who.Email != "learner@example.com" || who.TokenFamily != "family-id" {
			t.Fatalf("verified identity not returned: %+v, %v", who, err)
		}
	}
	if userCalls.Load() != 1 || jwksCalls.Load() != 1 {
		t.Fatal("cache did not avoid redundant calls")
	}
	for _, bad := range []jwt.MapClaims{
		{"iss": "not-my-user-pool"}, {"client_id": "different-client"}, {"token_use": "id"},
		{"origin_jti": nil}, {"exp": nil}, {"exp": time.Now().Add(-time.Minute).Unix()}, {"sub": ""},
		{"email": "learner@example.com", "email_verified": false},
	} {
		if _, err := v.Verify(req(bad)); !errors.Is(err, ErrUnauthorized) {
			t.Errorf("expected denial for %v, got %v", bad, err)
		}
	}
	if userCalls.Load() != 1 {
		t.Error("looked up email before token validation")
	}
	if _, err := v.Verify(req(jwt.MapClaims{"sub": "other"})); !errors.Is(err, ErrUnauthorized) {
		t.Fatal("userInfo subject mismatch accepted")
	}
	if _, err := v.Verify(req(jwt.MapClaims{"email": "other@example.com", "email_verified": true})); !errors.Is(err, ErrNotAllowed) {
		t.Error("non-member accepted")
	}
	kid = "rotated"
	rotated := req(nil)
	if _, err := v.Verify(rotated); !errors.Is(err, ErrUnauthorized) || jwksCalls.Load() != 1 {
		t.Fatal("unknown key cooldown not enforced")
	}
	v.keys.refreshAfter = time.Time{}
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := v.Verify(rotated); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	if jwksCalls.Load() != 2 {
		t.Fatalf("rotation: expected one refresh; got %d total key fetches", jwksCalls.Load())
	}
}
