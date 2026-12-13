// Package cardgen validates note content and derives stable card identities.
// IDs, not the current position of a template, gap, or pin, carry review history.
package cardgen

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

type Choice struct {
	Text      string `json:"text"`
	Rationale string `json:"rationale"`
}

type Gap struct {
	GapIndex             int      `json:"gapIndex"`
	Start                *int     `json:"start,omitempty"`
	End                  *int     `json:"end,omitempty"`
	Answer               string   `json:"answer"`
	Hint                 string   `json:"hint"`
	Choices              []Choice `json:"choices"`
	ExcludedAlternatives []string `json:"excludedAlternatives"`
	ShuffleChoices       bool     `json:"shuffleChoices"`
}

type Cloze struct {
	Gaps []Gap `json:"gaps"`
}

type Pin struct {
	LabelIndex int      `json:"labelIndex"`
	Text       string   `json:"text"`
	AnchorX    *float64 `json:"anchorX"`
	AnchorY    *float64 `json:"anchorY"`
	BadgeX     *float64 `json:"badgeX"`
	BadgeY     *float64 `json:"badgeY"`
}

type Occlusion struct {
	ImageMediaID    string `json:"imageMediaId"`
	HideOtherLabels bool   `json:"hideOtherLabels"`
	Labels          []Pin  `json:"labels"`
}

type Distractor struct {
	Kanji          string `json:"kanji"`
	Gloss          string `json:"gloss"`
	SimilarityType string `json:"similarityType"`
	TargetIndex    int    `json:"targetIndex"`
	Pinned         bool   `json:"pinned"`
}

type Gloss struct {
	Kanji   string `json:"kanji"`
	Reading string `json:"reading"`
	Gloss   string `json:"gloss"`
}

type Kanji struct {
	TargetWord    string       `json:"targetWord"`
	Distractors   []Distractor `json:"distractors"`
	ShuffleTiles  bool         `json:"shuffleTiles"`
	TargetGlosses []Gloss      `json:"targetGlosses"`
}

func length(s string) int { return utf8.RuneCountInString(s) }
func nonblank(s string, maximum int) bool {
	return strings.TrimSpace(s) != "" && length(s) <= maximum
}

func (c Cloze) Validate() error {
	if len(c.Gaps) < 1 || len(c.Gaps) > 20 {
		return errors.New("cloze needs 1–20 numbered gaps")
	}
	seen := map[int]bool{}
	for _, g := range c.Gaps {
		if g.GapIndex < 1 || g.GapIndex > 20 || seen[g.GapIndex] {
			return errors.New("provide distinct gap indexes between 1 and 20")
		}
		seen[g.GapIndex] = true
		if !nonblank(g.Answer, 200) || length(g.Hint) > 200 {
			return fmt.Errorf("invalid answer or hint for gap %d", g.GapIndex)
		}
		if len(g.Choices) > 6 || len(g.ExcludedAlternatives) > 10 {
			return fmt.Errorf("too many choices or alternatives for gap %d", g.GapIndex)
		}
		distinct := map[string]bool{}
		for _, x := range append(slices.Clone(g.ExcludedAlternatives), g.Answer) {
			distinct[NormalizeSearch(x)] = true
		}
		for _, choice := range g.Choices {
			key := NormalizeSearch(choice.Text)
			if !nonblank(choice.Text, 200) || length(choice.Rationale) > 300 || distinct[key] {
				return fmt.Errorf("invalid or conflicting distractor for gap %d", g.GapIndex)
			}
			distinct[key] = true
		}
	}
	return nil
}

// Optional offsets come from an HTML textarea, so use UTF-16 code units
// rather than UTF-8 bytes or Unicode code points. Without a valid selection
// a repeated word would silently mask the wrong occurrence during review.
func (c Cloze) validatePassage(passage string) error {
	text := utf16.Encode([]rune(passage))
	used := make([]bool, len(text))
	for _, g := range c.Gaps {
		if g.Start == nil && g.End == nil {
			// Legacy cards have only the answer, not selection metadata.
			if !strings.Contains(passage, g.Answer) {
				return fmt.Errorf("gap %d is no longer in the passage", g.GapIndex)
			}
			continue
		}
		if g.Start == nil || g.End == nil || *g.Start < 0 || *g.Start >= *g.End || *g.End > len(text) ||
			!slices.Equal(text[*g.Start:*g.End], utf16.Encode([]rune(g.Answer))) {
			return fmt.Errorf("select gap %d again in the updated passage", g.GapIndex)
		}
		for i := *g.Start; i < *g.End; i++ {
			if used[i] {
				return errors.New("cloze gaps cannot overlap")
			}
			used[i] = true
		}
	}
	return nil
}

var clozePattern = regexp.MustCompile(`\{\{c([1-9][0-9]?)::([^{}]+)\}\}`)

// ParseCloze supports Anki-style plain-text imports. Explicit structured gaps
// from the editor remain authoritative, including their indexes and rationales.
func ParseCloze(passage string) (Cloze, error) {
	var c Cloze
	matches := clozePattern.FindAllStringSubmatch(passage, 21)
	if len(matches) != strings.Count(passage, "{{c") {
		return c, errors.New("malformed cloze markup")
	}
	for _, m := range matches {
		index, _ := strconv.Atoi(m[1])
		answer, hint, _ := strings.Cut(m[2], "::")
		c.Gaps = append(c.Gaps, Gap{GapIndex: index, Answer: answer, Hint: hint, Choices: []Choice{}})
	}
	return c, c.Validate()
}

func (o Occlusion) Validate() error {
	if !nonblank(o.ImageMediaID, 128) || len(o.Labels) < 1 || len(o.Labels) > 20 {
		return errors.New("choose an image and add 1–20 labeled pins")
	}
	seen := map[int]bool{}
	for _, pin := range o.Labels {
		if pin.LabelIndex < 1 || pin.LabelIndex > 20 || seen[pin.LabelIndex] || !nonblank(pin.Text, 120) {
			return errors.New("each pin needs a distinct index from 1–20 and text of 1–120 characters")
		}
		seen[pin.LabelIndex] = true
		for _, v := range []*float64{pin.AnchorX, pin.AnchorY, pin.BadgeX, pin.BadgeY} {
			if v == nil || !(*v >= 0 && *v <= 1) {
				return errors.New("pin anchors and badge coordinates must be between zero and one")
			}
		}
	}
	return nil
}

func (k Kanji) Validate() error {
	n := length(k.TargetWord)
	if n < 1 || n > 8 || !utf8.ValidString(k.TargetWord) || strings.IndexFunc(k.TargetWord, unicode.IsSpace) != -1 {
		return errors.New("target word must have 1–8 characters")
	}
	if len(k.Distractors) < 1 || len(k.Distractors) > 11 {
		return errors.New("provide 1–11 distractors")
	}
	used := map[string]bool{}
	for _, r := range k.TargetWord {
		used[string(r)] = true
	}
	if len(used)+len(k.Distractors) > 12 {
		return errors.New("use at most 12 unique tiles")
	}
	for _, gloss := range k.TargetGlosses {
		if !used[gloss.Kanji] || length(gloss.Gloss) > 80 || length(gloss.Reading) > 40 {
			return errors.New("target glosses must refer to a character in the target word")
		}
	}
	for _, d := range k.Distractors {
		if !nonblank(d.Kanji, 1) || length(d.Gloss) > 80 || used[d.Kanji] {
			return errors.New("each distractor must be one distinct character outside the target word")
		}
		if d.TargetIndex < 0 || d.TargetIndex >= n || !slices.Contains([]string{"shape", "meaning", "radical", "manual"}, d.SimilarityType) {
			return errors.New("invalid target position or similarity type")
		}
		used[d.Kanji] = true
	}
	return nil
}

type Template struct {
	TemplateID                 string `json:"templateId"`
	TypeAnswerFieldID          string `json:"typeAnswerFieldId"`
	OptionalReverseFlagFieldID string `json:"optionalReverseFlagFieldId"`
}

type Spec struct {
	CardKey    string `json:"cardKey"`
	TemplateID string `json:"templateId"`
	Ordinal    int    `json:"ordinal"`
}

func decode(value any, dst any) error {
	b, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, dst)
}

func enabled(value any) bool {
	switch v := value.(type) {
	case bool:
		return v
	case float64:
		return v != 0
	case string:
		switch NormalizeSearch(v) {
		case "", "false", "no", "off", "0":
			return false
		}
		return true
	case []any:
		return len(v) > 0
	}
	return false
}

// Generate accepts the JSON-shaped values of a saved note and its type.
// For cloze and occlusion the index, not a template cross product, determines
// cardinality. A note must always produce at least one usable card.
func Generate(kind string, templates, fields, cloze, occlusion, kanji any) ([]Spec, error) {
	var layouts []Template
	if err := decode(templates, &layouts); err != nil || len(layouts) == 0 || len(layouts) > 10 {
		return nil, errors.New("a note type needs 1–10 templates")
	}
	seen := map[string]bool{}
	for _, layout := range layouts {
		if !nonblank(layout.TemplateID, 60) || seen[layout.TemplateID] {
			return nil, errors.New("each template needs a distinct ID")
		}
		seen[layout.TemplateID] = true
	}
	var values map[string]any
	if err := decode(fields, &values); err != nil {
		return nil, errors.New("invalid note fields")
	}
	var out []Spec
	add := func(key, template string) {
		out = append(out, Spec{CardKey: key, TemplateID: template, Ordinal: len(out) + 1})
	}
	switch kind {
	case "cloze":
		var cfg Cloze
		if err := decode(cloze, &cfg); err != nil {
			return nil, errors.New("invalid cloze config")
		}
		if err := cfg.Validate(); err != nil {
			return nil, err
		}
		if passage, ok := values["front"].(string); ok {
			if err := cfg.validatePassage(passage); err != nil {
				return nil, err
			}
		}
		for _, gap := range cfg.Gaps {
			add("cloze:"+strconv.Itoa(gap.GapIndex), layouts[0].TemplateID)
		}
		return out, nil
	case "image_occlusion":
		var cfg Occlusion
		if err := decode(occlusion, &cfg); err != nil {
			return nil, errors.New("invalid occlusion config")
		}
		if err := cfg.Validate(); err != nil {
			return nil, err
		}
		for _, pin := range cfg.Labels {
			add("io:"+strconv.Itoa(pin.LabelIndex), layouts[0].TemplateID)
		}
		return out, nil
	case "kanji_builder":
		var cfg Kanji
		if err := decode(kanji, &cfg); err != nil {
			return nil, errors.New("invalid Kanji config")
		}
		if err := cfg.Validate(); err != nil {
			return nil, err
		}
	case "basic", "basic_reversed", "basic_optional_reversed", "optional_reversed", "type_answer", "photo_recall", "custom":
	default:
		return nil, errors.New("unknown note type")
	}
	// Explicit metadata survives reordering and cloning. Older optional
	// layouts may omit it; prefer the built-in reverse ID over its position.
	legacyReverse := -1
	if (kind == "basic_optional_reversed" || kind == "optional_reversed") && !slices.ContainsFunc(layouts, func(t Template) bool { return t.OptionalReverseFlagFieldID != "" }) {
		legacyReverse = slices.IndexFunc(layouts, func(t Template) bool { return t.TemplateID == "reverse" })
		if legacyReverse < 0 {
			legacyReverse = 1
		}
	}
	for i, t := range layouts {
		flag := t.OptionalReverseFlagFieldID
		if i == legacyReverse {
			flag = "reverse"
		}
		if flag != "" && !enabled(values[flag]) {
			continue
		}
		if kind == "type_answer" || t.TypeAnswerFieldID != "" {
			answer, _ := values[t.TypeAnswerFieldID].(string)
			if t.TypeAnswerFieldID == "" || !nonblank(answer, 4000) {
				return nil, errors.New("type answer needs a non-empty answer field")
			}
		}
		add("tpl:"+t.TemplateID, t.TemplateID)
	}
	if len(out) == 0 {
		return nil, errors.New("note did not produce any cards")
	}
	return out, nil
}
