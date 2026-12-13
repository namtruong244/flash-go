package store

import (
	"context"
	"encoding/json"
	"errors"
)

// DeckQueue is a durable marker, committed alongside its deck. It contains
// no card IDs, desired status or expiry: the current parent always wins.
const DeckQueue = "deckQueue"

func HasDeckQueueWork(records []Record) bool {
	for _, r := range records {
		if r.Kind == DeckQueue {
			return true
		}
	}
	return false
}

// ReconcileDeckQueues catches up the sparse queue index for one deck, or all
// marked decks in a verified subject's partition when deckID is empty. The
// return value is true if work might remain. All readers must still validate
// the authoritative parent, as with any eventually consistent GSI.
//
// Reuse a partition read only while the revision fence holds. An intervening
// restore, rating, move or deletion invalidates the remaining projection.
func ReconcileDeckQueues(ctx context.Context, db Repository, user, deckID string, budget int) (pending bool, err error) {
	if !validUser(user) || budget < 1 || budget > 250 {
		return true, ErrInvalid
	}
	for budget > 0 {
		rows, version, e := db.Load(ctx, user)
		if errors.Is(e, ErrConflict) {
			budget--
			continue
		}
		if e != nil {
			return true, e
		}
		var markers []Record
		disabled := map[string]bool{}
		for _, r := range rows {
			if r.Kind == DeckQueue && (deckID == "" || r.ID == deckID) {
				markers = append(markers, Record{Kind: DeckQueue, ID: r.ID})
				disabled[r.ID] = true // Missing parents never enter the queue.
			}
		}
		if len(markers) == 0 {
			return false, nil
		}
		for _, r := range rows {
			if _, marked := disabled[r.ID]; r.Kind == "deck" && marked {
				var d struct{ Status string }
				if json.Unmarshal(r.Data, &d) != nil {
					return true, ErrInvalid
				}
				disabled[r.ID] = d.Status != "active"
			}
		}
		pending, e = projectQueues(ctx, rows, markers, disabled, func(puts, deletes []Record) error {
			budget--
			if err := db.Apply(ctx, user, version, puts, deletes); err != nil {
				return err
			}
			version++
			return nil
		}, budget)
		if !errors.Is(e, ErrConflict) {
			return pending, e
		}
	}
	return true, nil
}

// Only flip the projection flag; a pending FSRS schedule, suspensions,
// bookmarks and historical fields must survive these background writes.
func projectQueues(ctx context.Context, rows, markers []Record, disabled map[string]bool, write func([]Record, []Record) error, budget int) (bool, error) {
	var puts []Record
	size := 0
	for _, r := range rows {
		if r.Kind != "card" {
			continue
		}
		if err := ctx.Err(); err != nil {
			return true, err
		}
		var card struct {
			DeckID        string
			QueueDisabled bool
		}
		if json.Unmarshal(r.Data, &card) != nil {
			return true, ErrInvalid
		}
		blocked, ok := disabled[card.DeckID]
		if !ok || card.QueueDisabled == blocked {
			continue
		}
		data := map[string]json.RawMessage{}
		if json.Unmarshal(r.Data, &data) != nil {
			return true, ErrInvalid
		}
		data["queueDisabled"] = json.RawMessage("false")
		if blocked {
			data["queueDisabled"] = json.RawMessage("true")
		}
		body, err := json.Marshal(data)
		if err != nil {
			return true, err
		}
		cost := len(body) + 4096
		if len(puts) == MaxChanges || size+cost > 3<<20 {
			if err = write(puts, nil); err != nil {
				return true, err
			}
			budget--
			if budget == 0 {
				return true, nil
			}
			puts = nil
			size = 0
		}
		r.Data = body
		puts = append(puts, r)
		size += cost
	}
	// Delete the markers only after all outstanding cards are current.
	// Fold them into the last transaction when space allows.
	for len(markers) > 0 {
		n := min(len(markers), MaxChanges-len(puts))
		if err := write(puts, markers[:n]); err != nil {
			return true, err
		}
		markers = markers[n:]
		puts = nil
		budget--
		if budget == 0 {
			break
		}
	}
	return len(markers) > 0, nil
}
