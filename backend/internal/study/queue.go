package study

import (
	"errors"
	"slices"
	"strings"
	"time"
	_ "time/tzdata" // Linux Lambda runtimes need not ship the user's IANA zone.
)

// DayBounds returns the UTC instants containing a student's civil day,
// [start,end). A local day need not last exactly 24 hours.
func DayBounds(now time.Time, zone string) (start, end time.Time, err error) {
	if zone == "" || zone == "Local" || len(zone) > 64 {
		return start, end, errors.New("expected an IANA time zone")
	}
	loc, err := time.LoadLocation(zone)
	if err != nil {
		return start, end, errors.New("unknown time zone")
	}
	y, m, d := now.In(loc).Date()
	wall := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	return dayBoundary(wall, loc), dayBoundary(wall.Add(day), loc), nil
}

// Convert a nominal midnight to the first valid instant of that civil date.
// time.Date can choose either side of an offset change, including a time on
// the previous date. Start with the preceding offset to get the first of two
// repeated midnights. If the offset already changed, recalculate with it.
func dayBoundary(wall time.Time, loc *time.Location) time.Time {
	_, before := wall.Add(-day).In(loc).Zone()
	first := wall.Add(-time.Duration(before) * time.Second)
	_, after := first.In(loc).Zone()
	if before == after {
		return first
	}
	second := wall.Add(-time.Duration(after) * time.Second)
	if _, offset := second.In(loc).Zone(); offset == after {
		return second
	}
	// Neither offset yields midnight: a forward jump skipped midnight
	// (or even the whole date). Use the exact transition instead.
	transition, _ := first.In(loc).ZoneBounds()
	return transition.UTC()
}

type Options struct {
	ReviewLimit     int    `json:"reviewLimit"`
	NewLimit        int    `json:"newLimit"`
	Order           string `json:"order"`
	AutoPlayAudio   bool   `json:"autoPlayAudio"`
	OverrideDaily   bool   `json:"-"`
	ExcludeLearning bool   `json:"-"`
}

func (o Options) Validate() error {
	if o.ReviewLimit < 0 || o.ReviewLimit > 2000 || o.NewLimit < 0 || o.NewLimit > 500 {
		return errors.New("expected reviewLimit 0–2000 and newLimit 0–500")
	}
	switch o.Order {
	case "", "reviews_first", "new_first", "mixed":
		return nil
	default:
		return errors.New("unknown study order")
	}
}

// Remaining subtracts today's non-undone introductions and reviews from
// per-deck quotas. Explicit session overrides can then be applied independently.
func (p Preset) Remaining(introduced, reviewed int, autoPlay bool) Options {
	return Options{
		NewLimit:    max(0, p.NewCardsPerDay-max(0, introduced)),
		ReviewLimit: max(0, p.MaxReviewsPerDay-max(0, reviewed)-max(0, introduced)),
		Order:       "mixed", AutoPlayAudio: autoPlay,
	}
}

type Candidate struct {
	CardID    string    `json:"cardId"`
	FSRS      State     `json:"fsrs"`
	CreatedAt time.Time `json:"createdAt"`
	Status    string    `json:"status"`
	Suspended bool      `json:"suspended"`
}

const LearnAhead = 20 * time.Minute

// Intraday learning never consumes the daily review allowance. Day-learning
// and regular reviews share it. The session's optional count overrides are
// a Flash Go feature, distinct from normal daily deck limits.
func Queue(cards []Candidate, options Options, now time.Time, zone string) ([]string, error) {
	if err := options.Validate(); err != nil {
		return nil, err
	}
	if zone == "" || zone == "Local" || len(zone) > 64 {
		return nil, errors.New("expected an IANA time zone")
	}
	loc, err := time.LoadLocation(zone)
	if err != nil {
		return nil, err
	}
	end := StudyStart(now.In(loc)).AddDate(0, 0, 1)
	var due, interday, fresh, ready, ahead []Candidate
	seen := make(map[string]bool, len(cards))
	for _, c := range cards {
		if c.CardID == "" || c.Status != "active" || c.Suspended || seen[c.CardID] {
			continue
		}
		seen[c.CardID] = true
		switch c.FSRS.State {
		case "new":
			fresh = append(fresh, c)
		case "review":
			if c.FSRS.Due.Before(end) {
				due = append(due, c)
			}
		case "learning", "relearning":
			if !c.FSRS.Due.Before(end) {
				continue
			}
			if !c.FSRS.Intraday() {
				interday = append(interday, c)
			} else if !options.ExcludeLearning {
				if !c.FSRS.Due.After(now) {
					ready = append(ready, c)
				} else if !c.FSRS.Due.After(now.Add(LearnAhead)) {
					ahead = append(ahead, c)
				}
			}
		}
	}
	byDue := func(a, b Candidate) int {
		if v := a.FSRS.Due.Compare(b.FSRS.Due); v != 0 {
			return v
		}
		return strings.Compare(a.CardID, b.CardID)
	}
	for _, set := range [][]Candidate{ready, ahead, interday, due} {
		slices.SortFunc(set, byDue)
	}
	slices.SortFunc(fresh, func(a, b Candidate) int {
		if v := a.CreatedAt.Compare(b.CreatedAt); v != 0 {
			return v
		}
		return strings.Compare(a.CardID, b.CardID)
	})
	interday = interday[:min(len(interday), options.ReviewLimit)]
	due = due[:min(len(due), options.ReviewLimit-len(interday))]
	main := merge(due, interday, "mixed")
	capNew := options.NewLimit
	if !options.OverrideDaily {
		capNew = min(capNew, options.ReviewLimit-len(main))
	}
	fresh = fresh[:min(len(fresh), capNew)]
	result := slices.Concat(ready, merge(main, fresh, options.Order), ahead)
	ids := make([]string, min(500, len(result)))
	for i := range ids {
		ids[i] = result[i].CardID
	}
	return ids, nil
}

// Mixed distributes both lists by the relative position of their next item.
// In a tie, take the review first.
func merge(a, b []Candidate, order string) []Candidate {
	joined := make([]Candidate, 0, len(a)+len(b))
	for i, j := 0, 0; i < len(a) || j < len(b); {
		fromB := order == "new_first" || (order == "mixed" && (j+1)*(len(a)+1) < (i+1)*(len(b)+1))
		if i == len(a) || (j < len(b) && fromB) {
			joined = append(joined, b[j])
			j++
		} else {
			joined = append(joined, a[i])
			i++
		}
	}
	return joined
}
