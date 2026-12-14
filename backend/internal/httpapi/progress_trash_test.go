package httpapi

import (
	"reflect"
	"testing"
	"time"
)

func TestProgressUndoAndTrashKeepsReviewHistory(t *testing.T) {
	h := newReviewHarness(t)
	n := h.add("ocean")
	h.add("shore")
	nid := str(n, "noteId")
	sess := h.start()
	card := str(rows(sess["cards"])[0], "cardId")
	path := "/study/sessions/" + str(sess, "sessionId")
	h.call("POST", path+"/reviews", ratingBody(card, firstID, "good"), 200)
	result := h.call("GET", "/progress/summary?range=7d", nil, 200)
	if num(result, "reviews") != 1 || num(result, "recallRatePercent") != 100 || num(result, "streakDays") != 1 {
		t.Fatal(result)
	}
	h.call("POST", path+"/undo", nil, 200)
	result = h.call("GET", "/progress/summary?range=7d", nil, 200)
	if num(result, "reviews") != 0 || num(result, "streakDays") != 0 {
		t.Fatal(result)
	}
	h.call("POST", path+"/reviews", ratingBody(card, secondID, "easy"), 200)
	before := h.snapshot().get("card", card)["fsrs"]
	h.call("DELETE", "/notes/"+nid, nil, 200)
	h.call("DELETE", "/decks/"+h.did, nil, 200)
	h.call("POST", "/trash/note/"+nid+"/restore", nil, 409)
	trash := h.call("GET", "/trash", nil, 200)
	if len(rows(trash["items"])) != 2 {
		t.Fatal(trash)
	}
	for _, item := range rows(trash["items"]) {
		if str(item, "deckName") != "Words" || num(item, "cardCount") != 1 {
			t.Fatal(item)
		}
	}
	h.call("POST", "/trash/deck/"+h.did+"/restore", nil, 200)
	h.call("POST", "/trash/note/"+nid+"/restore", nil, 200)
	if after := h.snapshot().get("card", card)["fsrs"]; !reflect.DeepEqual(before, after) {
		t.Fatalf("FSRS changed across restore: %v => %v", before, after)
	}
	tl := h.call("GET", "/progress/cards/"+card+"/timeline", nil, 200)
	if str(tl, "noteId") == "" || str(tl, "deckId") != h.did || str(tl, "secondaryText") != "answer" || str(tl, "templateName") == "" || str(tl, "due") != str(obj(before), "due") {
		t.Fatal(tl)
	}
	history := h.call("GET", "/progress/history?limit=1", nil, 200)
	if num(history, "total") != 1 || len(rows(history["reviews"])) != 1 {
		t.Fatal(history)
	}
	if _, mutated := h.snapshot().get("review", secondID)["imageUrl"]; mutated {
		t.Fatal("report metadata mutated historical event")
	}
	if len(rows(tl["reviews"])) != 1 || obj(tl["preset"])["name"] != "Everyday" {
		t.Fatal(tl)
	}
}
func TestPresetRescheduleAndTrashExpiry(t *testing.T) {
	h := newReviewHarness(t)
	note := h.add("book")
	sess := h.start()
	card := str(rows(sess["cards"])[0], "cardId")
	h.call("POST", "/study/sessions/"+str(sess, "sessionId")+"/reviews", ratingBody(card, firstID, "easy"), 200)
	preset := M{"name": "Short", "desiredRetention": 0.97, "newCardsPerDay": 10, "maxReviewsPerDay": 30, "relearningSteps": []string{"10m"}, "applyToDeckId": h.did}
	made := h.call("POST", "/fsrs-presets", preset, 201)
	preset["applyToExistingNow"] = true
	delete(preset, "applyToDeckId")
	out := h.call("PUT", "/fsrs-presets/"+str(made, "presetId"), preset, 200)
	if num(out, "rescheduledCount") != 1 {
		t.Fatal(out)
	}
	nid := str(note, "noteId")
	h.call("DELETE", "/notes/"+nid, nil, 200)
	h.now = h.now.Add(time.Hour * 24 * 31)
	h.call("POST", "/trash/note/"+nid+"/restore", nil, 404)
	if t0 := h.call("GET", "/trash", nil, 200); len(rows(t0["items"])) != 0 {
		t.Fatal(t0)
	}
}
