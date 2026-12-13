package store

import (
	"encoding/json"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

// Only the verified subject, never an identifier from the request body, may
// establish a partition. '#' separates components in all of the index keys.
var userPattern = regexp.MustCompile("^[A-Za-z0-9_.:@+-]{1,128}$")
var kindPattern = regexp.MustCompile("^[A-Za-z][A-Za-z0-9_-]{0,63}$")

func validUser(user string) bool { return userPattern.MatchString(user) }
func isGuard(sk string) bool     { return strings.HasPrefix(sk, "REVEVENT#") }

func sortKey(r Record) (string, error) {
	if !kindPattern.MatchString(r.Kind) || !utf8.ValidString(r.ID) || len(r.ID) > 768 || strings.ContainsAny(r.ID, "\x00\n\r") {
		return "", ErrInvalid
	}
	kind := strings.ToUpper(r.Kind)
	switch kind {
	case "PROFILE", "USERACCOUNT":
		return "PROFILE", nil
	case "DEVICESESSION":
		kind = "DEVICE"
	case "FSRSPRESET":
		kind = "PRESET"
	case "STUDYSESSION":
		kind = "SESSION"
	case "REVIEWLOG":
		kind = "REVIEW"
	case "DAILYSTATS":
		kind = "DAILY"
	case "MEDIAASSET":
		kind = "MEDIA"
	}
	if r.ID == "" {
		return "", ErrInvalid
	}
	id := r.ID
	if kind == "REVIEW" && !strings.Contains(id, "#") {
		var v struct{ ReviewedAt string }
		if json.Unmarshal(r.Data, &v) == nil && v.ReviewedAt != "" {
			if _, err := time.Parse(time.RFC3339Nano, v.ReviewedAt); err != nil {
				return "", ErrInvalid
			}
			id = v.ReviewedAt + "#" + id
		}
	}
	return kind + "#" + id, nil
}

type projections struct {
	GSI1PK, GSI1SK, GSI2PK, GSI2SK string
	TTL                            int64
}

func project(pk, sk string, r Record) (projections, error) {
	var v struct {
		TTL                             int64
		Status, DeckStatus, NoteStatus  string
		CardID, NoteID, DeckID, CardKey string
		UpdatedAt, CreatedAt, PurgeAt   string
		Suspended, QueueDisabled        bool
		FSRS                            struct{ State, Due string }
	}
	if err := json.Unmarshal(r.Data, &v); err != nil || v.TTL < 0 {
		return projections{}, ErrInvalid
	}
	ix := projections{TTL: v.TTL}
	kind, _, _ := strings.Cut(sk, "#")
	switch kind {
	case "DECK", "NOTE":
		if v.Status == "trashed" && v.PurgeAt != "" {
			ix.GSI1PK = pk + "#TRASH"
			ix.GSI1SK = "EXPIRES#" + v.PurgeAt + "#" + sk
		} else if kind == "NOTE" && v.Status == "active" && v.UpdatedAt != "" {
			ix.GSI1PK = pk + "#NOTES"
			ix.GSI1SK = "UPDATED#" + v.UpdatedAt + "#" + r.ID
		}
	case "CARD":
		if v.NoteID != "" && v.CardKey != "" {
			ix.GSI1PK = pk + "#NOTE#" + v.NoteID
			ix.GSI1SK = "CARD#" + v.CardKey
		}
		// A card mutation must also reflect parent deck/note archival. No
		// request can populate GSI2 explicitly from its own JSON.
		if v.Status == "active" && !v.Suspended && !v.QueueDisabled && v.DeckID != "" &&
			(v.DeckStatus == "" || v.DeckStatus == "active") && (v.NoteStatus == "" || v.NoteStatus == "active") {
			switch v.FSRS.State {
			case "new":
				if v.CreatedAt != "" {
					ix.GSI2SK = "NEW#" + v.DeckID + "#" + v.CreatedAt + "#" + r.ID
				}
			case "learning", "review", "relearning":
				if v.FSRS.Due != "" {
					ix.GSI2SK = "DUE#" + v.FSRS.Due + "#" + v.DeckID + "#" + r.ID
				}
			}
			if ix.GSI2SK != "" {
				ix.GSI2PK = pk + "#QUEUE"
			}
		}
	case "SESSION":
		if (v.Status == "paused" || v.Status == "active") && v.UpdatedAt != "" {
			ix.GSI1PK = pk + "#SESSIONS"
			ix.GSI1SK = "ACTIVE#" + v.UpdatedAt + "#" + r.ID
		}
	case "REVIEW":
		if v.CardID != "" {
			ix.GSI1PK = pk + "#CARD#" + v.CardID
			ix.GSI1SK = sk
		}
	}
	if len(ix.GSI1PK) > 2048 || len(ix.GSI2PK) > 2048 || len(ix.GSI1SK) > 1024 || len(ix.GSI2SK) > 1024 {
		return projections{}, ErrInvalid
	}
	return ix, nil
}
