package media

import (
	"bytes"
	"encoding/json"
	"unicode/utf8"
)

type rectangle struct {
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Width  float64 `json:"width"`
	Height float64 `json:"height"`
}

func decodeMetadata(m map[string]any, dest any) error {
	b, err := json.Marshal(m)
	if err != nil || len(b) > 4096 {
		return ErrInvalid
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	if err := d.Decode(dest); err != nil {
		return ErrInvalid
	}
	return nil
}

func cropBox(meta map[string]any) (rectangle, error) {
	var box rectangle
	if meta["x"] == nil || meta["y"] == nil || len(meta) != 4 || decodeMetadata(meta, &box) != nil ||
		box.Width <= 0 || box.Height <= 0 || box.X < 0 || box.Y < 0 || box.X+box.Width > 1 || box.Y+box.Height > 1 {
		return rectangle{}, ErrInvalid
	}
	return box, nil
}

// ValidateMeta checks optional metadata before committing to permanent storage.
func ValidateMeta(kind string, audioMeta, cropMeta map[string]any) error {
	switch kind {
	case "audio":
		if len(cropMeta) != 0 {
			return ErrInvalid
		}
		if len(audioMeta) == 0 {
			return nil
		}
		var a struct {
			IPA      string     `json:"ipa"`
			Accent   string     `json:"accent"`
			Duration int        `json:"durationMs"`
			Peaks    []*float64 `json:"waveformPeaks"`
		}
		if err := decodeMetadata(audioMeta, &a); err != nil {
			return err
		}
		if utf8.RuneCountInString(a.IPA) > 64 || a.Duration < 0 || a.Duration > 120000 || len(a.Peaks) > 64 {
			return ErrInvalid
		}
		if _, ok := audioMeta["accent"]; ok {
			switch a.Accent {
			case "us", "uk", "jp", "other":
			default:
				return ErrInvalid
			}
		}
		for _, v := range a.Peaks {
			if v == nil || *v < 0 || *v > 1 {
				return ErrInvalid
			}
		}
		return nil
	case "image":
		if len(audioMeta) != 0 {
			return ErrInvalid
		}
		if len(cropMeta) == 0 {
			return nil
		}
		_, err := cropBox(cropMeta)
		return err
	default:
		return ErrInvalid
	}
}
