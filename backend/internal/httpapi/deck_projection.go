package httpapi

import (
	"context"
	"log/slog"
	"time"

	"github.com/namtruong244/flash-go/backend/internal/store"
)

// Deck status is the authorization for study, not the queue index. Keep small
// transitions atomic down to the card row. Larger ones publish only status +
// a marker; there is no point where the active queue contains half the deck.
func markDeckQueue(c *call, did string, enabled bool) {
	blocked := !enabled
	pending := c.s.get(store.DeckQueue, did) != nil
	var changes []M
	size := len(c.s.old["deck\x00"+did].Data) + 4096
	for id, card := range c.s.by["card"] {
		if pending {
			break
		}
		if str(card, "deckId") != did || flag(card, "queueDisabled") == blocked {
			continue
		}
		changes = append(changes, card)
		size += len(c.s.old["card\x00"+id].Data) + 4096
		pending = len(changes)+1 > store.MaxChanges || size > batchBytes
	}
	if pending {
		c.s.set(store.DeckQueue, did, M{"job": id(), "queuedAt": stamp(c.now)})
		return
	}
	for _, card := range changes {
		card["queueDisabled"] = blocked
	}
}

// Called only after the domain transaction commits. Projection failures do
// not undo or replay the domain action: report deferred work and leave the
// marker for maintenance. No goroutine survives the HTTP request.
func (s *Server) finishDeckProjection(ctx context.Context, user string, puts []store.Record, result any) {
	for _, r := range puts {
		if r.Kind != store.DeckQueue {
			continue
		}
		work, cancel := context.WithTimeout(ctx, 2*time.Second)
		pending, err := store.ReconcileDeckQueues(work, s.repo, user, r.ID, 8)
		cancel()
		if err != nil || pending {
			slog.Warn("deck queue projection deferred to maintenance")
			if data, ok := result.(M); ok && data != nil {
				data["queueProjectionPending"] = true
			}
		}
	}
}
