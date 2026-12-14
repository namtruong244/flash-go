package httpapi

import (
	"fmt"
	"reflect"
	"slices"
	"testing"
	"time"
)

func TestSingleCardAgainRetryIsBoundedAndReplaySafe(t *testing.T) {
	h := newReviewHarness(t)
	h.add("solo")
	session := h.start()
	sid := str(session, "sessionId")
	path := "/study/sessions/" + sid
	face := rows(session["cards"])[0]
	cid := str(face, "cardId")
	var first M
	for i := range 8 {
		body := ratingBody(cid, fmt.Sprintf("fe18452d-1111-4000-9011-%012d", i), "again")
		body["expectedCardEventId"] = face["cardEventId"]
		body["expectedRequeue"] = true
		if i == 0 {
			first = body
		}
		result := h.call("POST", path+"/reviews", body, 200)
		face = obj(result["requeueCard"])
		if flag(result, "completed") || result["sessionSummary"] != nil ||
			str(face, "cardEventId") != str(body, "reviewEventId") ||
			str(obj(obj(face["intervalPreviews"])["again"]), "label") != "1 min" ||
			!slices.Equal(stringsOf(face["requeueRatings"]), []string{"again", "hard", "good"}) {
			t.Fatal("wrong retry state or stale preview", result)
		}
		stale := ratingBody(cid, secondID, "easy")
		stale["expectedCardEventId"] = body["expectedCardEventId"]
		h.call("POST", path+"/reviews", stale, 409)
		if duplicate := h.call("POST", path+"/reviews", body, 200); !flag(duplicate, "deduplicated") || !reflect.DeepEqual(duplicate["requeueCard"], face) {
			t.Fatal("lost ACK must return the same retry without enqueueing twice", duplicate)
		}
		saved := h.snapshot().get("session", sid)
		if !slices.Equal(stringsOf(saved["cardIds"]), []string{cid}) || !slices.Equal(stringsOf(saved["againCardIds"]), []string{cid}) ||
			num(saved, "currentIndex") != 0 || num(saved, "reviewedCount") != float64(i+1) {
			t.Fatal("queue grew or stale two-tab submission was accepted", saved)
		}
	}
	if replay := h.call("POST", path+"/reviews", first, 200); replay["requeueCard"] != nil || !flag(replay, "deduplicated") {
		t.Fatal("resurrected a superseded retry", replay)
	}
	oldState := h.snapshot().get("card", cid)["fsrs"]
	again := h.call("POST", path+"/reviews", ratingBody(cid, firstID, "hard"), 200)
	if flag(again, "completed") || again["requeueCard"] == nil {
		t.Fatal("an ungraduated short step was dropped", again)
	}
	undone := h.call("POST", path+"/undo", nil, 200)
	if num(undone, "reviewedCount") != 8 || !reflect.DeepEqual(h.snapshot().get("card", cid)["fsrs"], oldState) {
		t.Fatal("undo changed the earlier attempts")
	}
	advance := h.call("POST", path+"/reviews", ratingBody(cid, thirdID, "good"), 200)
	if flag(advance, "completed") || slices.Contains(stringsOf(obj(advance["requeueCard"])["requeueRatings"]), "good") {
		t.Fatal("Good must advance to the last step, then graduate", advance)
	}
	finish := h.call("POST", path+"/reviews", ratingBody(cid, "21381978-4444-4000-9141-03703b11c360", "good"), 200)
	summary := obj(finish["sessionSummary"])
	if !flag(finish, "completed") || num(summary, "totalCards") != 1 || num(summary, "reviewedCount") != 10 ||
		num(summary, "recalled") != 2 || num(obj(summary["ratingCounts"]), "again") != 8 {
		t.Fatal("ratings and unique cards conflated", finish)
	}
	day := h.snapshot().get("daily", "2026-12-13#"+h.did)
	if num(day, "introduced") != 1 || num(day, "reviews") != 10 || num(day, "inSessionRetries") != 9 {
		t.Fatal("retry corrupted deck counts", day)
	}
}

func TestReviewLapseUsesPresetStepsAndDoesNotPullLongStepsForward(t *testing.T) {
	for _, step := range []string{"10m", "19m", "20m", "1h"} {
		t.Run(step, func(t *testing.T) {
			h := newReviewHarness(t)
			h.now = h.now.Add(-12 * time.Hour)
			h.add("remember")
			h.call("POST", "/fsrs-presets", M{"name": "Lapses", "desiredRetention": 0.9, "newCardsPerDay": 4,
				"maxReviewsPerDay": 3, "relearningSteps": []string{step, "15m"}, "applyToDeckId": h.did}, 201)
			first := h.start()
			cid := str(rows(first["cards"])[0], "cardId")
			h.call("POST", "/study/sessions/"+str(first, "sessionId")+"/reviews", ratingBody(cid, firstID, "easy"), 200)
			h.now = when(obj(h.snapshot().get("card", cid)["fsrs"]), "due")
			session := h.start()
			path := "/study/sessions/" + str(session, "sessionId")
			duration, _ := time.ParseDuration(step)
			short := slices.Contains(stringsOf(rows(session["cards"])[0]["requeueRatings"]), "again")
			body := ratingBody(cid, secondID, "again")
			body["expectedRequeue"] = !short
			h.call("POST", path+"/reviews", body, 409)
			body["expectedRequeue"] = short
			res := h.call("POST", path+"/reviews", body, 200)
			fsrs := obj(h.snapshot().get("card", cid)["fsrs"])
			delay := when(fsrs, "due").Sub(h.now)
			if short != (delay <= 20*time.Minute) || str(fsrs, "state") != "relearning" || num(fsrs, "lapses") != 1 || delay < duration || delay >= duration+min(5*time.Minute, duration/4) {
				t.Fatal("incorrect actual FSRS transition", fsrs)
			}
			if !short {
				if !flag(res, "completed") || res["requeueCard"] != nil {
					t.Fatal("long step shown too early", res)
				}
				h.now = when(fsrs, "due").Add(-20*time.Minute - time.Second)
				h.call("POST", "/study/sessions", M{"mode": "deck_review", "deckId": h.did}, 409)
				h.now = h.now.Add(time.Second)
				if next := h.start(); str(rows(next["cards"])[0], "cardId") != cid {
					t.Fatal("long step did not become due")
				}
				return
			}
			if flag(res, "completed") || !slices.Contains(stringsOf(obj(res["requeueCard"])["requeueRatings"]), "good") {
				t.Fatal("short step lost", res)
			}
			next := h.call("POST", path+"/reviews", ratingBody(cid, thirdID, "good"), 200)
			if flag(next, "completed") || num(obj(h.snapshot().get("card", cid)["fsrs"]), "step") != 1 {
				t.Fatal("intermediate step missing")
			}
			done := h.call("POST", path+"/reviews", ratingBody(cid, "21381978-4444-4000-9141-03703b11c360", "good"), 200)
			fsrs = obj(h.snapshot().get("card", cid)["fsrs"])
			if !flag(done, "completed") || str(fsrs, "state") != "review" || num(fsrs, "lapses") != 1 || num(fsrs, "reps") != 4 {
				t.Fatal("did not graduate through custom steps", fsrs)
			}
		})
	}
}

func TestRetryCannotReviveRemovedOrSupersededCard(t *testing.T) {
	for _, remove := range []bool{true, false} {
		h := newReviewHarness(t)
		h.add("active")
		s := h.start()
		path := "/study/sessions/" + str(s, "sessionId")
		card := rows(s["cards"])[0]
		cid := str(card, "cardId")
		h.call("POST", path+"/reviews", ratingBody(cid, firstID, "again"), 200)
		if remove {
			h.call("DELETE", "/notes/"+str(card, "noteId"), nil, 200)
		} else {
			other := h.call("POST", "/study/sessions", M{"mode": "difficult_practice"}, 201)
			h.call("POST", "/study/sessions/"+str(other, "sessionId")+"/reviews", ratingBody(cid, secondID, "easy"), 200)
		}
		h.call("POST", path+"/reviews", ratingBody(cid, thirdID, "again"), 409)
		h.call("POST", path+"/undo", nil, 409)
		resumed := h.call("GET", path, nil, 200)
		if str(resumed, "status") != "completed" || len(rows(resumed["cards"])) != 0 || num(obj(resumed["sessionSummary"]), "totalCards") != 1 {
			t.Fatal("stale retry or lost history", resumed)
		}
	}
}
