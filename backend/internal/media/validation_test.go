package media

import (
	"bytes"
	"image"
	"image/png"
	"testing"
)

func TestMediaValidation(t *testing.T) {
	for _, c := range []struct {
		k, m, f string
		n       int64
		ok      bool
	}{
		{"image", "image/webp", "雪.webp", MaxBytes, true},
		{"audio", "audio/ogg", "voice.ogg", 1, true},
		{"image", "image/gif", "../file.gif", 512, false},
		{"audio", "image/jpeg", "img.jpg", 512, false},
		{"image", "image/svg+xml", "icon.svg", 5, false},
		{"audio", "audio/mpeg", "music.mp3", MaxBytes + 1, false},
		{"audio", "audio/mpeg", "music.mp3", 0, false},
	} {
		if (Validate(c.k, c.m, c.f, c.n) == nil) != c.ok {
			t.Errorf("%+v", c)
		}
	}
	var out bytes.Buffer
	if err := png.Encode(&out, image.NewRGBA(image.Rect(0, 0, 1, 1))); err != nil {
		t.Fatal(err)
	}
	if err := Check(out.Bytes(), "image/png"); err != nil {
		t.Fatal(err)
	}
	if Check([]byte("<html>"), "image/png") == nil || Check(out.Bytes(), "image/gif") == nil || Check(out.Bytes(), "audio/wav") == nil {
		t.Fatal("accepted invalid type")
	}
	if err := Check([]byte("\xff\xfb\x90\x64"), "audio/mpeg"); err != nil {
		t.Fatal(err)
	}
	if Ext("image/jpeg") != "jpg" || Ext("unknown") != "" {
		t.Fatal("extension")
	}
}

func TestMediaMetadata(t *testing.T) {
	a := map[string]any{"ipa": "fəʊn", "accent": "uk", "durationMs": 120000, "waveformPeaks": []float64{0, .25, 1}}
	if err := ValidateMeta("audio", a, nil); err != nil {
		t.Fatal(err)
	}
	if ValidateMeta("image", a, nil) == nil {
		t.Fatal("accepted unsupported attachment")
	}
	for _, bad := range []map[string]any{{"accent": "bad"}, {"ipa": 12}, {"durationMs": 120001}, {"waveformPeaks": []any{1.1}}, {"waveformPeaks": make([]float64, 65)}, {"unexpected": true}} {
		if ValidateMeta("audio", bad, nil) == nil {
			t.Error(bad)
		}
	}
	for _, bad := range []map[string]any{{"width": 1, "height": 1}, {"x": -1, "y": 0, "width": 1, "height": 1}, {"x": 0, "y": 0, "width": 0, "height": .1}} {
		if ValidateMeta("image", nil, bad) == nil {
			t.Error(bad)
		}
	}
}
