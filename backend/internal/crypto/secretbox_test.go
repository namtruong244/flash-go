package crypto

import (
	"encoding/base64"
	"testing"
)

func TestBoundSecret(t *testing.T) {
	master := make([]byte, 32)
	const secret = "test-not-a-live-token-1234"
	c1, err := Encrypt(master, "u1", secret)
	if err != nil {
		t.Fatal(err)
	}
	c2, err := Encrypt(master, "u1", secret)
	if err != nil || c1 == c2 {
		t.Fatal("must use fresh nonce")
	}
	if got, err := Decrypt(master, "u1", c1); err != nil || got != secret {
		t.Fatal("round trip failed")
	}
	if _, err := Decrypt(master, "u2", c1); err == nil {
		t.Error("different account read key")
	}
	raw, _ := base64.StdEncoding.DecodeString(c1)
	raw[len(raw)-1] ^= 1
	if _, err := Decrypt(master, "u1", base64.StdEncoding.EncodeToString(raw)); err == nil {
		t.Error("undetected tampering")
	}
	for _, bad := range []string{"", "aWQ=", "bad..."} {
		if _, err := Decrypt(master, "u1", bad); err == nil {
			t.Error("accepted malformed key")
		}
	}
	if _, err := Encrypt(master[:16], "u1", secret); err == nil {
		t.Error("expected AES-256")
	}
	if _, err := Encrypt(master, "", "key"); err == nil {
		t.Error("expected owner")
	}
	if Hint(secret) != "test...1234" || Hint("short") != "****" || Hint("") != "" {
		t.Error("unsafe hint")
	}
}
