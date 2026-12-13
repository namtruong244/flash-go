package cardgen

import (
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/namtruong244/flash-go/backend/internal/study"
)

// Mirrors the optional "perch" pair in 06 · Flashcard Review. The field
// reference belongs to the template, never to its position in the list.
func TestOptionalReverseIsPerNoteAndSurvivesLayoutReordering(t *testing.T) {
	forward := Template{TemplateID: "forward"}
	reverse := Template{TemplateID: "reverse", OptionalReverseFlagFieldID: "addReverse"}
	for _, in := range []struct {
		signal any
		on     bool
	}{
		{nil, false}, {"", false}, {" \t ", false}, {" FALSE ", false}, {"off", false}, {"No", false}, {false, false}, {0, false},
		{"yes", true}, {"1", true}, {true, true}, {1, true},
	} {
		fields := map[string]any{"front": "perch", "back": "To sit on a branch or ledge.", "addReverse": in.signal}
		for _, layouts := range [][]Template{{forward, reverse}, {reverse, forward}} {
			specs, err := Generate("basic_optional_reversed", layouts, fields, nil, nil, nil)
			if err != nil {
				t.Fatalf("signal %v: %v", in.signal, err)
			}
			want := []Spec{{"tpl:forward", "forward", 1}}
			if in.on {
				want = []Spec{{"tpl:" + layouts[0].TemplateID, layouts[0].TemplateID, 1}, {"tpl:" + layouts[1].TemplateID, layouts[1].TemplateID, 2}}
			}
			if !slices.Equal(specs, want) {
				t.Fatalf("signal %v: got %v, want %v", in.signal, specs, want)
			}
		}
	}
	// Removing the built-in flag from an older template must not make
	// the forward card conditional if the reverse template was moved first.
	reverse.OptionalReverseFlagFieldID = ""
	for _, kind := range []string{"basic_optional_reversed", "basic_reversed"} {
		got, err := Generate(kind, []Template{reverse, forward}, nil, nil, nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		want := []Spec{{"tpl:forward", "forward", 1}}
		if kind == "basic_reversed" {
			want = []Spec{{"tpl:reverse", "reverse", 1}, {"tpl:forward", "forward", 2}}
		}
		if !slices.Equal(got, want) {
			t.Fatalf("%s: %v", kind, got)
		}
	}
}

func TestIndependentSiblingMemoryAfterOptionalReverseIsToggled(t *testing.T) {
	now := time.Date(2026, 12, 12, 23, 0, 0, 0, time.UTC)
	next := 0
	id := func() string {
		next++
		if next > 2 {
			t.Fatal("recreated a sibling instead of restoring its history")
		}
		return []string{"a", "b"}[next-1]
	}
	render := func(previous []map[string]any, enabled bool) ([]map[string]any, []map[string]any) {
		t.Helper()
		ts := []Template{{TemplateID: "forward"}, {TemplateID: "reverse", OptionalReverseFlagFieldID: "reverse"}}
		specs, err := Generate("basic_optional_reversed", ts, map[string]any{"front": "perch", "back": "To sit on a branch or ledge.", "reverse": enabled}, nil, nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		cards, dropped, err := Reconcile(previous, specs, id, now)
		if err != nil {
			t.Fatal(err)
		}
		return cards, dropped
	}
	both, _ := render(nil, true)
	p := study.DefaultPreset()
	for i, rating := range []string{"easy", "again"} {
		memory, err := study.Next(study.New(now), p, rating, now)
		if err != nil {
			t.Fatal(err)
		}
		both[i]["fsrs"] = memory
	}
	forward, removed := render(both, false)
	if len(forward) != 1 || len(removed) != 1 || removed[0]["cardId"] != "b" {
		t.Fatal(forward, removed)
	}
	removed[0]["status"] = "retired"
	now = now.Add(time.Minute)
	restored, _ := render(append(forward, removed...), true)
	var candidates []study.Candidate
	if err := decode(restored, &candidates); err != nil {
		t.Fatal(err)
	}
	got, err := study.Queue(candidates, p.Remaining(2, 0, true), now, "Asia/Ho_Chi_Minh")
	if err != nil || !slices.Equal(got, []string{"b"}) || next != 2 {
		t.Fatalf("only the reverse should be due, got %v: %v", got, err)
	}
	for i, card := range restored {
		if !reflect.DeepEqual(card["fsrs"], both[i]["fsrs"]) {
			t.Errorf("history lost for %v", card["cardId"])
		}
	}
}

// T047 computes the LCS on the client. The server must select the intended
// field, preserving case and Unicode, not grade or normalize it as search text.
func TestTypeAnswerChecksSelectedFieldOnly(t *testing.T) {
	fields := map[string]any{"front": "To move with quick, light wingbeats.", "back": "flutter", "hint": "Use a double t."}
	template := Template{TemplateID: "listen", TypeAnswerFieldID: "answer"}
	for _, v := range []struct {
		answer any
		ok     bool
	}{
		{"flutter", true}, {"𠮷", true}, {"Ca\u0301", true}, {strings.Repeat("𠮷", 4000), true},
		{nil, false}, {true, false}, {0, false}, {[]string{"flutter"}, false}, {"\u3000", false}, {strings.Repeat("𠮷", 4001), false},
	} {
		fields["answer"] = v.answer
		for _, kind := range []string{"type_answer", "custom"} {
			got, err := Generate(kind, []Template{template}, fields, nil, nil, nil)
			if (err == nil) != v.ok || v.ok && !slices.Equal(got, []Spec{{"tpl:listen", "listen", 1}}) {
				t.Fatalf("%s: %v %v", kind, got, err)
			}
			if !reflect.DeepEqual(fields["answer"], v.answer) {
				t.Fatal("changed source answer")
			}
		}
	}
	// A non-empty default back field cannot mask missing configuration.
	if _, err := Generate("type_answer", []Template{{TemplateID: "listen"}}, fields, nil, nil, nil); err == nil {
		t.Fatal("accepted unspecified expected field")
	}
}

func TestClozeReviewPrototypeUsesDistinctPassageSelections(t *testing.T) {
	passage := "The kingfisher dived into the river for a fish."
	config := map[string]any{"gaps": []map[string]any{
		{"gapIndex": 1, "answer": "dived", "start": 15, "end": 20, "hint": "Past tense of dive", "shuffleChoices": true,
			"choices":              []Choice{{"dives", "Present tense."}, {"diving", "Needs a helping verb."}, {"dive", "Base form."}},
			"excludedAlternatives": []string{"dove"}},
		{"gapIndex": 2, "answer": "river", "start": 30, "end": 35, "hint": "Body of water"},
	}}
	generate := func(passage string, config any) ([]Spec, error) {
		return Generate("cloze", []Template{{TemplateID: "gap"}}, map[string]any{"front": passage}, config, nil, nil)
	}
	got, err := generate(passage, config)
	if err != nil || !slices.Equal(got, []Spec{{"cloze:1", "gap", 1}, {"cloze:2", "gap", 2}}) {
		t.Fatal(got, err)
	}
	if _, err := generate(strings.ReplaceAll(passage, "river", "lake"), config); err == nil {
		t.Fatal("accepted a stale gap")
	}
	// Browsers count selection offsets in UTF-16 code units. A leading
	// supplementary-plane character occupies two units, not one or four.
	passage = "𠮷 flies, flies"
	cfg := func(start, end int) any {
		return map[string]any{"gaps": []map[string]any{
			{"gapIndex": 1, "answer": "flies", "start": 3, "end": 8},
			{"gapIndex": 2, "answer": "flies", "start": start, "end": end},
		}}
	}
	if _, err := generate(passage, cfg(10, 15)); err != nil {
		t.Fatal(err)
	}
	for _, bounds := range [][2]int{{3, 8}, {9, 14}, {10, 14}, {10, 16}, {-1, 5}, {10, 3}} {
		if _, err := generate(passage, cfg(bounds[0], bounds[1])); err == nil {
			t.Errorf("accepted invalid selection: %v", bounds)
		}
	}
}

// Verify the card counts from pages 04, 06 and 07 without confusing tiles,
// labels or AI alternatives with templates.
func TestReviewExamplesCardIdentities(t *testing.T) {
	diagram := map[string]any{"imageMediaId": "bird", "hideOtherLabels": true, "labels": []map[string]any{
		{"labelIndex": 1, "text": "Beak", "anchorX": 0.2, "anchorY": 0.2, "badgeX": 0, "badgeY": 0},
		{"labelIndex": 2, "text": "Wing", "anchorX": 0.4, "anchorY": 0.2, "badgeX": 0.5, "badgeY": 0.4},
		{"labelIndex": 3, "text": "Tail", "anchorX": 0.8, "anchorY": 0.1, "badgeX": 1, "badgeY": 0.4},
	}}
	bicycle := Kanji{TargetWord: "自転車", ShuffleTiles: true,
		TargetGlosses: []Gloss{{"自", "じ", "self"}, {"転", "てん", "turn"}, {"車", "しゃ", "vehicle"}},
		Distractors:   []Distractor{{"目", "eye", "shape", 0, true}, {"白", "white", "shape", 0, false}, {"伝", "convey", "shape", 1, false}, {"東", "east", "shape", 2, false}, {"輪", "wheel", "radical", 2, false}},
	}
	single := []Template{{TemplateID: "forward"}}
	two := []Template{{TemplateID: "forward"}, {TemplateID: "reverse"}}
	for _, example := range []struct {
		kind             string
		layouts          []Template
		fields           map[string]string
		occlusion, kanji any
		keys             []string
	}{
		{"basic", single, map[string]string{"front": "glide", "back": "To move smoothly through the air."}, nil, nil, []string{"tpl:forward"}},
		{"basic_reversed", two, map[string]string{"front": "hover", "back": "To stay in one place in the air."}, nil, nil, []string{"tpl:forward", "tpl:reverse"}},
		{"photo_recall", single, map[string]string{"image": "bird", "back": "hover"}, nil, nil, []string{"tpl:forward"}},
		{"image_occlusion", two, map[string]string{"image": "bird"}, diagram, nil, []string{"io:1", "io:2", "io:3"}},
		{"kanji_builder", single, map[string]string{"front": "自転車", "back": "Bicycle", "reading": "じてんしゃ"}, nil, bicycle, []string{"tpl:forward"}},
	} {
		specs, err := Generate(example.kind, example.layouts, example.fields, nil, example.occlusion, example.kanji)
		if err != nil || len(specs) != len(example.keys) {
			t.Fatalf("%s: %v %v", example.kind, specs, err)
		}
		for i, spec := range specs {
			if spec.CardKey != example.keys[i] || spec.Ordinal != i+1 {
				t.Errorf("%s: unexpected card %v", example.kind, spec)
			}
		}
	}
}
