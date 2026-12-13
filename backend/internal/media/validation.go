// Package media validates upload metadata before presigning and checks the
// stored object's bytes before exposing it as completed media.
package media

import (
	"bytes"
	"encoding/binary"
	"errors"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"strings"
	"unicode"
	"unicode/utf8"
)

const MaxBytes = 5 << 20

var formats = map[string]string{
	"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
	"audio/mpeg": "mp3", "audio/wav": "wav", "audio/ogg": "ogg", "audio/webm": "webm", "audio/mp4": "m4a",
}

// Ext returns a canonical bare extension. Client filenames never set object keys.
func Ext(mime string) string { return formats[mime] }

func Validate(kind, mime, filename string, size int64) error {
	if size < 1 || size > MaxBytes {
		return errors.New("media must be 1 byte to 5 MB")
	}
	if Ext(mime) == "" || !strings.HasPrefix(mime, kind+"/") {
		return errors.New("unsupported media type for this upload")
	}
	if !utf8.ValidString(filename) || utf8.RuneCountInString(filename) > 160 || strings.TrimSpace(filename) == "" || filename == "." || filename == ".." || strings.ContainsAny(filename, "/\\:") || strings.IndexFunc(filename, unicode.IsControl) >= 0 {
		return errors.New("provide a filename of up to 160 characters without a directory")
	}
	return nil
}

func Check(data []byte, mime string) error {
	if len(data) < 1 || len(data) > MaxBytes {
		return errors.New("media must be 1 byte to 5 MB")
	}
	if !matches(data, mime) {
		return errors.New("file contents do not match the declared media type")
	}
	return nil
}

// matches checks container signatures, not complete audio decoding. Images
// passed to the cropper are also decoded under a separate pixel limit.
func matches(b []byte, mime string) bool {
	switch mime {
	case "image/jpeg", "image/png", "image/gif":
		cfg, fmt, err := image.DecodeConfig(bytes.NewReader(b))
		return err == nil && "image/"+fmt == mime && cfg.Width > 0 && cfg.Height > 0
	case "image/webp":
		return riff(b, "WEBP") && len(b) > 20 && (string(b[12:16]) == "VP8 " || string(b[12:16]) == "VP8X" || string(b[12:16]) == "VP8L")
	case "audio/wav":
		return riff(b, "WAVE") && len(b) >= 36
	case "audio/ogg":
		return len(b) > 27 && string(b[:5]) == "OggS\x00"
	case "audio/mpeg":
		if len(b) < 4 {
			return false
		}
		if len(b) > 10 && string(b[:3]) == "ID3" && b[3] >= 2 && b[3] <= 4 {
			return true
		}
		return b[0] == 0xff && b[1]&0xe0 == 0xe0 && b[1]&0x06 != 0 && b[2]&0xf0 != 0xf0 && b[2]&0x0c != 0x0c
	case "audio/mp4":
		if len(b) < 16 || string(b[4:8]) != "ftyp" {
			return false
		}
		size := binary.BigEndian.Uint32(b[:4])
		return size >= 16 && size <= uint32(len(b)) && (string(b[8:12]) == "M4A " || bytes.Contains(b, []byte("soun")))
	case "audio/webm":
		return len(b) > 8 && bytes.Equal(b[:4], []byte{0x1a, 0x45, 0xdf, 0xa3}) && bytes.Contains(b[:min(512, len(b))], []byte("webm"))
	}
	return false
}
func riff(b []byte, kind string) bool {
	return len(b) >= 12 && string(b[:4]) == "RIFF" && string(b[8:12]) == kind
}
