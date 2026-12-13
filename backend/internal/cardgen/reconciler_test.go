package cardgen

import (
	"reflect"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

func TestStableTemplateIdentityAndRetirement(t *testing.T) {
	layouts := []Template{{TemplateID: "a"}, {TemplateID: "b", OptionalReverseFlagFieldID: "reverse"}}
	gen := func(value string) []Spec {
		t.Helper()
		specs, err := Generate("basic_optional_reversed", layouts, map[string]string{"reverse": value}, nil, nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		return specs
	}
	ids := []string{"first", "second"}
	newID := func() string {
		if len(ids) == 0 {
			t.Fatal("existing card was replaced")
		}
		v := ids[0]
		ids = ids[1:]
		return v
	}
	now := time.Unix(1700000000, 0).UTC()
	pair, removed, err := Reconcile(nil, gen("yes"), newID, now)
	if err != nil || len(removed) != 0 || len(pair) != 2 || pair[1]["cardKey"] != "tpl:b" {
		t.Fatal(pair, removed, err)
	}
	pair[1]["bookmarked"] = true
	fs := pair[1]["fsrs"].(map[string]any)
	fs["reps"] = 7
	one, retired, err := Reconcile(pair, gen("false"), newID, now.Add(time.Hour))
	if err != nil || len(one) != 1 || len(retired) != 1 || one[0]["cardId"] != "first" || retired[0]["cardId"] != "second" {
		t.Fatal(one, retired, err)
	}
	retired[0]["status"] = "retired"
	specs := []Spec{{"tpl:b", "b", 1}, {"tpl:a", "a", 2}}
	both, _, err := Reconcile(append(one, retired...), specs, newID, now.Add(2*time.Hour))
	if err != nil || len(both) != 2 || both[0]["cardId"] != "second" || both[0]["status"] != "active" || both[0]["bookmarked"] != true || !reflect.DeepEqual(both[0]["fsrs"], fs) || both[0]["ordinal"] != 1 {
		t.Fatal(both, err)
	}
	if retired[0]["status"] != "retired" || retired[0]["ordinal"] != 2 {
		t.Fatal("input record mutated")
	}
	if _, _, err = Reconcile(pair, append(specs, Spec{"tpl:a", "a", 3}), newID, now); err == nil {
		t.Fatal("accepted duplicate key")
	}
}

func TestClozeGeneratesOneCardPerIndex(t *testing.T) {
	c, err := ParseCloze("{{c3::自転車::a vehicle}}で{{c1::駅}}へ")
	if err != nil || len(c.Gaps) != 2 || c.Gaps[0].Hint != "a vehicle" {
		t.Fatal(c, err)
	}
	ts := []Template{{TemplateID: "x"}}
	specs, err := Generate("cloze", ts, nil, c, nil, nil)
	if err != nil || !reflect.DeepEqual(specs, []Spec{{"cloze:3", "x", 1}, {"cloze:1", "x", 2}}) {
		t.Fatal(specs, err)
	}
	for _, s := range []string{"no gap", "{{c1:: }}", "{{c0::a}}", "{{c1::a}} {{c1::b}}", "{{c2::missing", "{{c21::test}}"} {
		if _, err := ParseCloze(s); err == nil {
			t.Errorf("accepted malformed passage %s", s)
		}
	}
	c.Gaps[0].Choices = []Choice{{Text: "future"}}
	c.Gaps[0].ExcludedAlternatives = []string{"Future"}
	if err := c.Validate(); err == nil {
		t.Fatal("excluded answer was included")
	}
}

func TestOcclusionPins(t *testing.T) {
	ts := []Template{{TemplateID: "diagram"}}
	labels := []map[string]any{
		{"labelIndex": 4, "text": "A", "anchorX": 0, "anchorY": 0.2, "badgeX": 1, "badgeY": 0},
		{"labelIndex": 1, "text": "B", "anchorX": 0.6, "anchorY": 0.4, "badgeX": 0.7, "badgeY": 0.8},
	}
	cfg := map[string]any{"imageMediaId": "image1", "hideOtherLabels": false, "labels": labels}
	gen := func() ([]Spec, error) { return Generate("image_occlusion", ts, nil, nil, cfg, nil) }
	specs, err := gen()
	if err != nil || !reflect.DeepEqual(specs, []Spec{{"io:4", "diagram", 1}, {"io:1", "diagram", 2}}) {
		t.Fatal(specs, err)
	}
	for key, val := range map[string]any{"labelIndex": 4, "anchorX": 1.1, "anchorY": nil, "badgeX": -0.1, "text": " "} {
		prior := labels[1][key]
		labels[1][key] = val
		if _, err := gen(); err == nil {
			t.Errorf("invalid %s accepted", key)
		}
		labels[1][key] = prior
	}
}

func TestKanjiRuneAndTrayBoundaries(t *testing.T) {
	k := Kanji{TargetWord: "自転車", Distractors: []Distractor{{Kanji: "白", TargetIndex: 0, SimilarityType: "shape", Pinned: true}},
		TargetGlosses: []Gloss{{Kanji: "転", Gloss: "turn", Reading: "てん"}}}
	specs, err := Generate("kanji_builder", []Template{{TemplateID: "tiles"}}, nil, nil, nil, k)
	if err != nil || len(specs) != 1 || specs[0].CardKey != "tpl:tiles" {
		t.Fatal(specs, err)
	}
	for _, target := range []string{"", "転転転転転転転転転", "転白", "転 車"} {
		invalid := k
		invalid.TargetWord = target
		if invalid.Validate() == nil {
			t.Errorf("accepted %s", target)
		}
	}
	k.TargetWord = "𠮷転"
	if err = k.Validate(); err != nil {
		t.Fatal("rune counts must not use UTF-8 byte counts", err)
	}
	k.Distractors[0].TargetIndex = 2
	if k.Validate() == nil {
		t.Fatal("target index outside target word")
	}
	k.Distractors[0].TargetIndex = 0
	for _, r := range "一二三四五六七八九十" {
		k.Distractors = append(k.Distractors, Distractor{Kanji: string(r), SimilarityType: "manual"})
	}
	if k.Validate() == nil {
		t.Fatal("accepted 13 unique tiles")
	}
	k.TargetWord = "転転"
	if err := k.Validate(); err != nil {
		t.Fatal("repeated target character may share a tile", err)
	}
}

func TestTypeAnswerAndSearch(t *testing.T) {
	ts := []Template{{TemplateID: "type", TypeAnswerFieldID: "expected"}}
	for _, text := range []string{"", " ", "flutter"} {
		_, err := Generate("type_answer", ts, map[string]string{"expected": text}, nil, nil, nil)
		if (err == nil) != (text == "flutter") {
			t.Fatal(text, err)
		}
	}
	if got := NormalizeSearch("  Straße  ", "\nKANJI ", "語"); got != "straße kanji 語" {
		t.Fatal(got)
	}
	if got := NormalizeSearch(strings.Repeat("語", 2010)); utf8.RuneCountInString(got) != 2000 || !utf8.ValidString(got) {
		t.Fatal("truncated by bytes")
	}
}
