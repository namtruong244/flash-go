package auth

import (
	"context"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"sync"
	"time"
)

type keyCache struct {
	mu                    sync.Mutex
	keys                  map[string]*rsa.PublicKey
	expires, refreshAfter time.Time
}

// Refresh lazily on cold start, expiry or a rotated key ID. Unknown key IDs
// never control the endpoint, never add cache entries, and cannot trigger a
// fetch on every request. No goroutine or polling timer lives across invocations.
func (v *Verifier) key(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	c := &v.keys
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	if key := c.keys[kid]; key != nil && now.Before(c.expires) {
		return key, nil
	}
	if now.Before(c.refreshAfter) {
		return nil, ErrUnauthorized
	}
	c.refreshAfter = now.Add(10 * time.Second)
	var result struct {
		Keys []struct {
			Kid string `json:"kid"`
			Kty string `json:"kty"`
			Alg string `json:"alg"`
			Use string `json:"use"`
			N   string `json:"n"`
			E   string `json:"e"`
		} `json:"keys"`
	}
	if err := v.getJSON(ctx, v.issuer+"/.well-known/jwks.json", "", &result); err != nil {
		return nil, ErrUnauthorized
	}
	keys := make(map[string]*rsa.PublicKey)
	for _, k := range result.Keys {
		if k.Kty != "RSA" || k.Alg != "RS256" || k.Use != "sig" || k.Kid == "" {
			continue
		}
		nBytes, nErr := base64.RawURLEncoding.DecodeString(k.N)
		eBytes, eErr := base64.RawURLEncoding.DecodeString(k.E)
		n := new(big.Int).SetBytes(nBytes)
		e := new(big.Int).SetBytes(eBytes)
		if nErr != nil || eErr != nil || n.BitLen() < 2048 || n.BitLen() > 8192 || e.BitLen() > 31 || e.Int64() < 3 || e.Bit(0) == 0 || keys[k.Kid] != nil {
			return nil, ErrUnauthorized
		}
		keys[k.Kid] = &rsa.PublicKey{N: n, E: int(e.Int64())}
	}
	c.keys = keys
	c.expires = now.Add(time.Hour)
	c.refreshAfter = now.Add(time.Minute)
	if key := keys[kid]; key != nil {
		return key, nil
	}
	return nil, ErrUnauthorized
}

func (v *Verifier) getJSON(ctx context.Context, endpoint, token string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return ErrUnauthorized
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := v.http.Do(req)
	if err != nil {
		return ErrUnauthorized
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return ErrUnauthorized
	}
	const limit = 64 << 10
	b, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil || len(b) > limit {
		return ErrUnauthorized
	}
	return json.Unmarshal(b, out)
}
