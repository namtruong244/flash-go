package httpapi

import (
	"reflect"
	"testing"

	"github.com/namtruong244/flash-go/backend/internal/auth"
	"github.com/namtruong244/flash-go/backend/internal/store"
)

func deckQueueTest(t *testing.T, n int) (*importDB, *reviewHarness) {
	t.Helper()
	db := scheduledDB(t, store.NewMemory(), n)
	v, err := auth.New(auth.Config{DevAuth: true})
	if err != nil {
		t.Fatal(err)
	}
	h := &reviewHarness{t: t, repo: db, handler: New(db, v, true, "", nil).Router(), did: "words"}
	return db, h
}

func TestDeckProjectionInterrupted(t *testing.T) {
	db, h := deckQueueTest(t, 220)
	before := h.snapshot()
	db.loseAck = 2 // Deck and marker commit, then the first batch loses its ACK.
	db.onWrite = func(n int, puts []store.Record) {
		if len(puts) > store.MaxChanges {
			t.Fatal("oversized queue update", n)
		}
		if n == 1 && (len(puts) != 2 || !store.HasDeckQueueWork(puts)) {
			t.Fatal("deck and marker did not commit together")
		}
	}
	result := h.call("POST", "/decks/words/archive", nil, 200)
	archived := h.snapshot()
	if !flag(result, "queueProjectionPending") || str(archived.get("deck", "words"), "status") != "archived" || len(archived.by[store.DeckQueue]) != 1 {
		t.Fatal("no durable pending work", result)
	}
	if len(rows(h.call("GET", "/decks", nil, 200)["decks"])) != 0 {
		t.Fatal("archived deck still active")
	}
	h.call("POST", "/study/sessions", M{"mode": "deck_review", "deckId": "words"}, 400)
	if pending, err := store.ReconcileDeckQueues(t.Context(), db, "dev", "", 1); err != nil || !pending {
		t.Fatal("maintenance exceeded one write", pending, err)
	}
	// A later restore supersedes the incomplete work; the marker contains
	// no stale disabled state that could undo the user's latest decision.
	h.call("POST", "/decks/words/restore", nil, 200)
	ready := h.snapshot()
	if !active(ready.get("deck", "words")) || len(ready.by[store.DeckQueue]) != 0 {
		t.Fatal("restore did not catch up")
	}
	for cid, card := range ready.by["card"] {
		if flag(card, "queueDisabled") || !reflect.DeepEqual(before.get("card", cid)["fsrs"], card["fsrs"]) {
			t.Fatal("restored card has incorrect schedule or eligibility")
		}
	}
	h.call("DELETE", "/decks/words", nil, 200)
	h.call("GET", "/decks/words", nil, 404)
	h.call("POST", "/study/sessions", M{"mode": "deck_review", "deckId": "words"}, 400)
	for _, card := range h.snapshot().by["card"] {
		if !flag(card, "queueDisabled") {
			t.Fatal("trashed card remains in queue index")
		}
	}
	h.call("POST", "/trash/deck/words/restore", nil, 200)
	final := h.snapshot()
	if !reflect.DeepEqual(final.by["review"], before.by["review"]) || len(final.by[store.DeckQueue]) != 0 {
		t.Fatal("lost historical review or left stale marker")
	}
	if len(rows(h.start()["cards"])) == 0 {
		t.Fatal("restored deck cannot be studied")
	}
}

func TestDeckProjectionConcurrentRestore(t *testing.T) {
	db, h := deckQueueTest(t, 180)
	db.onWrite = func(n int, _ []store.Record) {
		if n == 2 {
			db.onWrite = nil
			h.call("POST", "/decks/words/restore", nil, 200)
		}
	}
	h.call("POST", "/decks/words/archive", nil, 200)
	st := h.snapshot()
	if len(st.by[store.DeckQueue]) != 0 || !active(st.get("deck", "words")) {
		t.Fatal("stale marker survived a concurrent restore")
	}
	for _, card := range st.by["card"] {
		if flag(card, "queueDisabled") {
			t.Fatal("stale queue state won against the restore")
		}
	}
}

func TestDeckProjectionMove(t *testing.T) {
	db, h := deckQueueTest(t, 5)
	h.call("POST", "/decks/words/archive", nil, 200)
	if db.commits != 1 {
		t.Fatal("small deck was not committed atomically")
	}
	notes := h.snapshot().all("note")
	target := h.call("POST", "/decks", M{"name": "Active"}, 201)
	did := str(target, "deckId")
	h.call("POST", "/notes/bulk", M{"moveToDeckId": did, "noteIds": []string{str(notes[0], "noteId")}}, 200)
	h.call("PUT", "/notes/"+str(notes[1], "noteId"), M{"deckId": did, "noteTypeId": "basic", "fields": notes[1]["fields"]}, 200)
	moved := 0
	for _, card := range h.snapshot().by["card"] {
		if str(card, "deckId") == did {
			moved++
			if flag(card, "queueDisabled") {
				t.Fatal("moved card kept archived parent flag")
			}
		} else if !flag(card, "queueDisabled") {
			t.Fatal("unrelated archived card enabled")
		}
	}
	if moved != 2 {
		t.Fatal("wrong move count", moved)
	}
}
