// Package crypto seals personal provider credentials. Ciphertexts are bound
// to both their owner and purpose, so copying a record never transfers access.
package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"strings"
)

var ErrSecret = errors.New("invalid provider key or master key")

func box(master []byte, userID string) (cipher.AEAD, []byte, error) {
	if len(master) != 32 || strings.TrimSpace(userID) == "" {
		return nil, nil, ErrSecret
	}
	block, err := aes.NewCipher(master)
	if err != nil {
		return nil, nil, ErrSecret
	}
	aead, err := cipher.NewGCM(block)
	return aead, []byte("flash-go:gemini:v1:" + userID), err
}

// Encrypt stores base64(nonce || ciphertext || GCM tag). Clearing the key
// should remove the record rather than encrypting an empty value.
func Encrypt(master []byte, userID, apiKey string) (string, error) {
	if len(apiKey) < 1 || len(apiKey) > 512 || strings.IndexFunc(apiKey, func(r rune) bool { return r < '!' || r > '~' }) >= 0 {
		return "", ErrSecret
	}
	aead, aad, err := box(master, userID)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err = rand.Read(nonce); err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(aead.Seal(nonce, nonce, []byte(apiKey), aad)), nil
}
func Decrypt(master []byte, userID, ciphertext string) (string, error) {
	aead, aad, err := box(master, userID)
	if err != nil || len(ciphertext) > 1024 {
		return "", ErrSecret
	}
	data, err := base64.StdEncoding.Strict().DecodeString(ciphertext)
	if err != nil || len(data) <= aead.NonceSize()+aead.Overhead() {
		return "", ErrSecret
	}
	n := aead.NonceSize()
	plain, err := aead.Open(nil, data[:n], data[n:], aad)
	if err != nil {
		return "", ErrSecret
	}
	return string(plain), nil
}
func Hint(apiKey string) string {
	apiKey = strings.TrimSpace(apiKey)
	if apiKey == "" {
		return ""
	}
	if len(apiKey) < 16 {
		return "****"
	}
	return apiKey[:4] + "..." + apiKey[len(apiKey)-4:]
}
