package httpapi

import (
	"reflect"
	"slices"
	"testing"
	"time"

	legacy "github.com/open-spaced-repetition/go-fsrs/v3"
)

func TestIntradayPreemptsMainAndUndoRestoresOrder(t *testing.T) {
	h := newReviewHarness(t)
	for _, w := range []string{"first", "second", "third", "fourth", "fifth"} {
		h.add(w)
	}
	s := h.start()
	cards := rows(s["cards"])
	id := func(i int) string { return str(cards[i], "cardId") }
	path := "/study/sessions/" + str(s, "sessionId")
	grade := func(i int, event, rating string) M {
		return h.call("POST", path+"/reviews", ratingBody(id(i), event, rating), 200)
	}
	first := grade(0, firstID, "good")
	if !slices.Equal(stringsOf(first["orderedCardIds"]), []string{id(1), id(2), id(3), id(0)}) {
		t.Fatal(first)
	}
	second := grade(1, secondID, "again")
	if !slices.Equal(stringsOf(second["orderedCardIds"]), []string{id(2), id(3), id(1), id(0)}) {
		t.Fatal("ahead ordered by insertion, not due", second)
	}
	// History and forecast use the user's calendar date, not a 04:00 key.
	// Good at 23:58 falls tomorrow; Again falls before local midnight.
	if stats := obj(h.call("GET", "/study/today", nil, 200)["todayStats"]); num(stats, "reviewed") != 2 || num(stats, "dueTomorrowCount") != 1 {
		t.Fatal("wrong civil totals before midnight", stats)
	}
	// Roll past midnight, but not the 04:00 day boundary; the Again card
	// matures while the third question is already on screen.
	h.now = h.now.Add(2 * time.Minute)
	after := grade(2, thirdID, "easy")
	if !slices.Equal(stringsOf(after["orderedCardIds"]), []string{id(2), id(1), id(3), id(0)}) || num(after, "currentIndex") != 1 {
		t.Fatal("mature learner did not preempt unseen work", after)
	}
	today := obj(h.call("GET", "/study/today", nil, 200)["todayStats"])
	progress := h.call("GET", "/progress/summary", nil, 200)
	history := rows(h.call("GET", "/progress/history?date=2026-12-14", nil, 200)["reviews"])
	forecast := rows(h.call("GET", "/progress/upcoming?days=7", nil, 200)["days"])
	if num(today, "reviewed") != 1 || num(today, "dueTomorrowCount") != 0 ||
		num(obj(progress["explore"]), "reviewsTodayCount") != 1 || num(progress, "streakDays") != 2 ||
		len(history) != 1 || str(history[0], "reviewEventId") != thirdID || str(forecast[0], "date") != "2026-12-14" ||
		num(forecast[0], "count") != 2 {
		t.Fatal("civil reports did not advance at midnight", today, progress)
	}
	if n := num(h.call("GET", "/decks/"+h.did, nil, 200), "newTodayCount"); n != 1 {
		t.Fatal("daily count rolled over at midnight or repeated a learning slot", n)
	}
	h.call("POST", path+"/pause", nil, 200)
	current := h.call("GET", path, nil, 200)
	if str(rows(current["cards"])[1], "cardId") != id(1) {
		t.Fatal("wrong resumed prompt")
	}
	undo := h.call("POST", path+"/undo", nil, 200)
	if str(rows(undo["cards"])[0], "cardId") != id(2) || num(undo, "currentIndex") != 0 {
		t.Fatal("undo skipped original prompt")
	}
	if num(h.call("GET", "/decks/"+h.did, nil, 200), "newTodayCount") != 2 {
		t.Fatal("undo did not repair study-day budget")
	}
	h.now = h.now.Add(4 * time.Hour)
	if num(h.call("GET", "/decks/"+h.did, nil, 200), "newTodayCount") != 3 {
		t.Fatal("daily limit did not reset at 04:00")
	}
}

func TestLongStepCanMatureDuringAnotherCard(t *testing.T) {
	h := newReviewHarness(t)
	h.add("mature")
	first := h.start()
	cid := str(rows(first["cards"])[0], "cardId")
	h.call("POST", "/study/sessions/"+str(first, "sessionId")+"/reviews", ratingBody(cid, firstID, "easy"), 200)
	h.now = when(obj(h.snapshot().get("card", cid)["fsrs"]), "due")
	h.add("new")
	h.call("POST", "/fsrs-presets", M{"name": "Long lapse", "desiredRetention": .9, "newCardsPerDay": 4, "maxReviewsPerDay": 100, "relearningSteps": []string{"1h"}, "applyToDeckId": h.did}, 201)
	s := h.call("POST", "/study/sessions", M{"mode": "deck_review", "deckId": h.did, "order": "reviews_first"}, 201)
	path := "/study/sessions/" + str(s, "sessionId")
	active := rows(s["cards"])
	if len(active) != 2 || str(active[0], "cardId") != cid {
		t.Fatal("expected review before unseen")
	}
	if num(obj(obj(active[0]["intervalPreviews"])["hard"]), "days") < 1 || slices.Contains(stringsOf(active[0]["requeueRatings"]), "hard") {
		t.Fatal("graduated Hard incorrectly sent to learning")
	}
	r := h.call("POST", path+"/reviews", ratingBody(cid, secondID, "again"), 200)
	if num(r, "currentIndex") != 1 || flag(r, "completed") {
		t.Fatal("long step pulled forward or session prematurely finished")
	}
	fs := obj(h.snapshot().get("card", cid)["fsrs"])
	h.now = when(fs, "due").Add(-20*time.Minute - time.Second)
	if num(h.call("GET", path, nil, 200), "currentIndex") != 1 {
		t.Fatal("learning step admitted before cutoff")
	}
	h.now = h.now.Add(time.Second)
	resumed := h.call("GET", path, nil, 200)
	if num(resumed, "currentIndex") != 0 || str(rows(resumed["cards"])[0], "cardId") == cid {
		t.Fatal("ahead learner should follow unseen cards")
	}
	h.now = when(fs, "due")
	if got := str(rows(h.call("GET", path, nil, 200)["cards"])[0], "cardId"); got != cid {
		t.Fatal("missed matured learner", got)
	}
	h.call("POST", path+"/reviews", ratingBody(cid, thirdID, "good"), 200)
	done := h.call("POST", path+"/reviews", ratingBody(str(active[1], "cardId"), "21381978-8888-4000-9141-03703b11c360", "easy"), 200)
	if num(obj(done["sessionSummary"]), "totalCards") != 2 || num(done, "reviewedCount") != 3 {
		t.Fatal("wrong attempt count", done)
	}
}

func TestFirstAgainAfterHardRetainsHistoryAcrossUndo(t *testing.T) {
	h := newReviewHarness(t)
	h.add("singleton")
	s := h.start()
	path := "/study/sessions/" + str(s, "sessionId")
	cid := str(rows(s["cards"])[0], "cardId")
	h.call("POST", path+"/reviews", ratingBody(cid, firstID, "hard"), 200)
	prior := h.snapshot().get("card", cid)["fsrs"]
	h.call("POST", path+"/reviews", ratingBody(cid, secondID, "again"), 200)
	h.call("POST", path+"/undo", nil, 200)
	if !reflect.DeepEqual(h.snapshot().get("card", cid)["fsrs"], prior) || len(stringsOf(h.snapshot().get("session", str(s, "sessionId"))["againCardIds"])) != 0 {
		t.Fatal("undo did not revert unique Again marker and prior state")
	}
	h.call("POST", path+"/reviews", ratingBody(cid, thirdID, "again"), 200)
	final := h.call("POST", path+"/reviews", ratingBody(cid, "21381978-9999-4000-9141-03703b11c360", "easy"), 200)
	summary := obj(final["sessionSummary"])
	if num(summary, "totalCards") != 1 || num(summary, "reviewedCount") != 3 || !slices.Equal(stringsOf(summary["againCardIds"]), []string{cid}) {
		t.Fatal(summary)
	}
}

// Simulate a paused session written before timed queues were introduced:
// no event map, no undo-order snapshot and only a requeued flag on the log.
func TestResumeLegacyAgainAndPreserveCustomWeights(t *testing.T) {
	h := newReviewHarness(t)
	h.add("legacy")
	weights := legacy.DefaultWeights()
	weights[0] = .455
	p := M{"name": "Custom", "newCardsPerDay": 4, "maxReviewsPerDay": 100, "desiredRetention": .9,
		"relearningSteps": []string{"10m"}, "weights": weights[:], "applyToDeckId": h.did}
	preset := h.call("POST", "/fsrs-presets", p, 201)
	s := h.start()
	sid, cid := str(s, "sessionId"), str(rows(s["cards"])[0], "cardId")
	path := "/study/sessions/" + sid
	h.call("POST", path+"/reviews", ratingBody(cid, firstID, "again"), 200)
	h.call("POST", path+"/pause", nil, 200)
	st := h.snapshot()
	before := st.get("card", cid)["fsrs"]
	if num(obj(before), "stability") != .455 {
		t.Fatal("custom weights not used")
	}
	session := st.get("session", sid)
	delete(session, "stepEvents")
	delete(session, "undoQueue")
	log := st.get("review", firstID)
	delete(log, "intraday")
	delete(log, "queueDue")
	delete(log, "firstAgain")
	puts, deletes, err := st.diff()
	if err != nil {
		t.Fatal(err)
	}
	_, rev, err := h.repo.Load(t.Context(), "dev")
	if err != nil {
		t.Fatal(err)
	}
	if err = h.repo.Apply(t.Context(), "dev", rev, puts, deletes); err != nil {
		t.Fatal(err)
	}

	delete(p, "weights")
	p["desiredRetention"] = .91
	saved := h.call("PUT", "/fsrs-presets/"+str(preset, "presetId"), p, 200)
	if !reflect.DeepEqual(saved["weights"], preset["weights"]) || len(arr(saved["weights"])) != 19 ||
		!reflect.DeepEqual(h.snapshot().get("card", cid)["fsrs"], before) {
		t.Fatal("preset edit reinterpreted a legacy vector or rewrote prior memory")
	}
	resumed := h.call("GET", path, nil, 200)
	if str(resumed, "status") != "active" || str(rows(resumed["cards"])[0], "cardEventId") != firstID {
		t.Fatal("missing legacy retry")
	}
	h.call("POST", path+"/reviews", ratingBody(cid, secondID, "hard"), 200)
	if str(obj(h.snapshot().get("session", sid)["stepEvents"]), cid) != secondID {
		t.Fatal("did not upgrade legacy pending queue")
	}
	h.call("POST", path+"/undo", nil, 200)
	if !reflect.DeepEqual(h.snapshot().get("card", cid)["fsrs"], before) {
		t.Fatal("legacy step did not survive undo")
	}
	finish := h.call("POST", path+"/reviews", ratingBody(cid, thirdID, "easy"), 200)
	summary := obj(finish["sessionSummary"])
	if !flag(finish, "completed") || num(summary, "reviewedCount") != 2 || num(summary, "totalCards") != 1 {
		t.Fatal("incorrect legacy completion", summary)
	}
}
