package httpapi

import (
	"reflect"
	"strings"
	"testing"
)

func TestSaveFieldSettingsPreservesTemplatesAndExistingValues(t *testing.T) {
	h := newReviewHarness(t)
	typ := h.call("POST", "/note-types", M{"name": "Observations", "cloneFromNoteTypeId": "basic"}, 201)
	id := str(typ, "noteTypeId")
	path := "/note-types/" + id + "/fields"
	added := h.call("POST", path, M{"name": "Memory cue", "type": "text", "showOnSide": "back"}, 201)
	fields := rows(added["fields"])
	extra := fields[len(fields)-1]
	key := str(extra, "fieldId")
	full := strings.Repeat("雀🪶", 1500)
	note := h.call("POST", "/notes", M{"deckId": h.did, "noteTypeId": id, "fields": M{"front": "sparrow", "back": "chim sẻ", key: full}}, 201)
	extra["name"] = "Cue"
	extra["hideWhenEmpty"] = false
	extra["notesWithData"] = 999
	saved := h.call("PUT", path, M{"fields": fields}, 200)
	updated := rows(saved["fields"])[len(fields)-1]
	if str(updated, "name") != "Cue" || flag(updated, "hideWhenEmpty") || num(updated, "notesWithData") != 1 || str(updated, "fieldId") != key {
		t.Fatalf("wrong field metadata: %v", updated)
	}
	extra["name"] = "This must not apply"
	extra["type"] = "number"
	h.call("PUT", path, M{"fields": fields}, 409)
	after := h.snapshot().get("noteType", id)
	field := rows(after["fields"])[len(fields)-1]
	if str(field, "name") != "Cue" || str(field, "type") != "text" || !reflect.DeepEqual(after["templates"], added["templates"]) {
		t.Fatal("invalid field change mutated settings or templates")
	}
	reloaded := h.call("GET", "/notes/"+str(note, "noteId"), nil, 200)
	if str(obj(reloaded["fields"]), key) != full || !reflect.DeepEqual(reloaded["cards"], note["cards"]) {
		t.Fatal("note was truncated or card history changed")
	}
}
