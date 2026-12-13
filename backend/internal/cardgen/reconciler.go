package cardgen

import (
	"errors"
	"maps"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/namtruong244/flash-go/backend/internal/study"
)

// NormalizeSearch is shared by indexing and filtering. Collapse insignificant
// whitespace, retaining multilingual content and diacritics.
func NormalizeSearch(parts ...string) string {
	s := strings.ToLower(strings.Join(strings.Fields(strings.Join(parts, " ")), " "))
	if utf8.RuneCountInString(s) > 2000 {
		return string([]rune(s)[:2000])
	}
	return s
}

// Reconcile works on a single note's previous cards. It does not mutate the
// stored maps. The caller sets parent IDs and persists both sets atomically;
// missing keys are returned separately for retirement, never silently reused.
func Reconcile(previous []map[string]any, specs []Spec, newID func() string, now time.Time) (cards, removed []map[string]any, err error) {
	existing := map[string]map[string]any{}
	ids := map[string]bool{}
	for _, card := range previous {
		key, _ := card["cardKey"].(string)
		id, _ := card["cardId"].(string)
		if key == "" || id == "" || ids[id] || existing[key] != nil {
			return nil, nil, errors.New("invalid or duplicate existing card")
		}
		existing[key] = card
		ids[id] = true
	}
	timestamp := now.UTC().Format(time.RFC3339Nano)
	kept := make(map[string]bool, len(specs))
	for i, spec := range specs {
		if !nonblank(spec.CardKey, 64) || spec.TemplateID == "" || kept[spec.CardKey] || spec.Ordinal != i+1 {
			return nil, nil, errors.New("invalid generated card key or ordinal")
		}
		kept[spec.CardKey] = true
		card := maps.Clone(existing[spec.CardKey])
		if card == nil {
			id := newID()
			if id == "" || ids[id] {
				return nil, nil, errors.New("invalid new card ID")
			}
			ids[id] = true
			var memory map[string]any
			if err := decode(study.New(now), &memory); err != nil {
				return nil, nil, err
			}
			card = map[string]any{"cardId": id, "cardKey": spec.CardKey, "fsrs": memory,
				"createdAt": timestamp, "status": "active", "suspended": false, "bookmarked": false}
		}
		if card["status"] == "retired" {
			// Re-enabling an optional reverse card or restoring a gap reuses its history.
			card["status"] = "active"
		}
		card["ordinal"] = spec.Ordinal
		card["templateId"] = spec.TemplateID
		card["updatedAt"] = timestamp
		cards = append(cards, card)
	}
	for _, card := range previous {
		if !kept[card["cardKey"].(string)] {
			removed = append(removed, card)
		}
	}
	return cards, removed, nil
}
