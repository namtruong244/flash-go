package httpapi

import (
	"net/http"
	"strings"
	"testing"

	"github.com/namtruong244/flash-go/backend/internal/auth"
	"github.com/namtruong244/flash-go/backend/internal/store"
)

func TestStarterDecksUseSafeOwnedMediaAndRichCards(t *testing.T) {
	for _, key := range []string{"starter_english", "starter_japanese"} {
		t.Run(key, func(t *testing.T) {
			v, err := auth.New(auth.Config{DevAuth: true})
			if err != nil {
				t.Fatal(err)
			}
			h := &reviewHarness{t: t, repo: store.NewMemory()}
			h.handler = New(h.repo, v, true, "", nil).Router()
			h.call(http.MethodPost, "/onboarding/study-plan", M{"displayName": "Learner", "dailyGoalMinutes": 10, "reminderTime": "08:00", "timezone": "Asia/Ho_Chi_Minh"}, 200)
			deck := h.call(http.MethodPost, "/onboarding/first-deck", M{"action": key}, 201)
			h.did = str(deck, "deckId")
			session := h.call(http.MethodPost, "/study/sessions", M{"deckId": h.did, "mode": "deck_review", "newLimit": 30}, 201)
			if num(session, "totalCards") < 15 {
				t.Fatalf("want rich starter: %v", session["totalCards"])
			}
			snap := h.snapshot()
			notes := map[string]int{}
			for _, n := range snap.all("note") {
				notes[str(n, "noteTypeId")]++
			}
			expected := []string{"basic", "basic_reversed", "type_answer", "cloze", "image_occlusion"}
			if key == "starter_japanese" {
				expected = append(expected, "kanji_builder")
			}
			for _, k := range expected {
				if notes[k] == 0 {
					t.Fatalf("missing note type %s: %v", k, notes)
				}
			}
			m := snap.all("media")
			if len(m) != 1 || len(starterAsset(m[0])) < 1024 || !strings.HasSuffix(str(m[0], "publicUrl"), "/assets/generated-1.jpg") {
				t.Fatalf("starter image not owned or available")
			}
			h.call(http.MethodPost, "/decks/"+h.did+"/export", M{"format": "csv_utf8", "includeMedia": true}, 200)
			// String-valued IDs must not make attached artwork retypable as text.
			typ := h.call("POST", "/note-types", M{"name": "Illustrated words"}, 201)
			tid := str(typ, "noteTypeId")
			path := "/note-types/" + tid + "/fields"
			edited := h.call("POST", path, M{"name": "Photo", "type": "image", "showOnSide": "front"}, 201)
			fields := rows(edited["fields"])
			photo := fields[len(fields)-1]
			note := h.call("POST", "/notes", M{"deckId": h.did, "noteTypeId": tid, "fields": M{
				"front": "bird", "back": "chim", str(photo, "fieldId"): str(m[0], "mediaId"),
			}}, 201)
			photo["type"] = "text"
			h.call("PUT", path, M{"fields": fields}, 409)
			list := h.call("GET", "/notes?noteTypeId="+tid, nil, 200)
			items := rows(list["notes"])
			if len(items) != 1 || str(items[0], "noteId") != str(note, "noteId") || str(items[0], "thumbnailUrl") != str(m[0], "publicUrl") {
				t.Fatal("rejected type change lost the attached image")
			}
		})
	}
}
