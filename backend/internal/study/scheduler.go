// Package study implements Anki-style FSRS-6 scheduling for every Flash Go
// client. No wall clock, database or network access is required by these functions.
package study

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"time"
)

// State is a complete, serializable scheduling snapshot. Keep it on the card
// and copy it to the review log before rating; undo restores that exact snapshot.
type State struct {
	State         string     `json:"state"`
	Due           time.Time  `json:"due"`
	Stability     float64    `json:"stability"`
	Difficulty    float64    `json:"difficulty"`
	ElapsedDays   int        `json:"elapsedDays"`
	ScheduledDays int        `json:"scheduledDays"`
	Reps          int        `json:"reps"`
	Lapses        int        `json:"lapses"`
	Step          int        `json:"step"`
	LastReview    *time.Time `json:"lastReview"`
}

type Preset struct {
	DesiredRetention    float64   `json:"desiredRetention"`
	NewCardsPerDay      int       `json:"newCardsPerDay"`
	MaxReviewsPerDay    int       `json:"maxReviewsPerDay"`
	RelearningSteps     []string  `json:"relearningSteps"`
	MaximumIntervalDays int       `json:"maximumIntervalDays"`
	Weights             []float64 `json:"weights,omitempty"`
}

type Interval struct {
	Label       string  `json:"label"`
	Days        float64 `json:"days"`
	DotPosition int     `json:"dotPosition"`
}

func New(now time.Time) State {
	return State{State: "new", Due: now.UTC()}
}

func DefaultPreset() Preset {
	return Preset{DesiredRetention: .9, NewCardsPerDay: 4, MaxReviewsPerDay: 100, RelearningSteps: []string{"10m"}, MaximumIntervalDays: 36500, Weights: slices.Clone(defaultWeights)}
}

const day = 24 * time.Hour

var stepFormat = regexp.MustCompile("^[1-9][0-9]{0,3}[mh]$")
var grades = [...]string{"again", "hard", "good", "easy"}

func finite(x float64) bool {
	return !math.IsNaN(x) && !math.IsInf(x, 0)
}

func (p Preset) Validate() error {
	switch {
	case !finite(p.DesiredRetention) || p.DesiredRetention < 0.7 || p.DesiredRetention > 0.99:
		return errors.New("desiredRetention must be within 0.70–0.99")
	case p.NewCardsPerDay < 0 || p.NewCardsPerDay > 500:
		return errors.New("newCardsPerDay must be within 0–500")
	case p.MaxReviewsPerDay < 1 || p.MaxReviewsPerDay > 2000:
		return errors.New("maxReviewsPerDay must be within 1–2000")
	case p.MaximumIntervalDays < 30 || p.MaximumIntervalDays > 36500:
		return errors.New("maximumIntervalDays must be within 30–36500")
	case len(p.RelearningSteps) < 1 || len(p.RelearningSteps) > 5:
		return errors.New("supply one to five relearning steps")
	case p.Weights != nil && len(p.Weights) != 19 && len(p.Weights) != 21:
		return errors.New("expected 21 FSRS-6 weights or a legacy 19-weight preset")
	}
	for _, w := range p.Weights {
		if !finite(w) || math.Abs(w) > math.MaxFloat32 {
			return errors.New("weights must be finite")
		}
	}
	for _, step := range p.RelearningSteps {
		d, err := time.ParseDuration(step)
		if err != nil || !stepFormat.MatchString(step) || d > day {
			return errors.New("use positive whole minutes or hours, up to 24h per relearning step")
		}
	}
	return nil
}

func (s State) Validate() error {
	if !slices.Contains([]string{"new", "learning", "relearning", "review"}, s.State) || s.Due.IsZero() {
		return errors.New("invalid FSRS state or due date")
	}
	if !finite(s.Stability) || s.Stability < 0 || !finite(s.Difficulty) || s.Difficulty < 0 || s.Difficulty > 10 ||
		s.ElapsedDays < 0 || s.ScheduledDays < 0 || s.Reps < 0 || s.Lapses < 0 || s.Step < 0 {
		return errors.New("invalid FSRS memory or counters")
	}
	if s.State != "new" && (s.LastReview == nil || s.LastReview.IsZero() || s.Stability == 0 || s.Difficulty == 0) {
		return errors.New("scheduled card needs a last review and positive stability and difficulty")
	}
	return nil
}

// Scheduling is deliberately separated from FSRS memory inference. The
// scheduler chooses the queue, step and constrained delay, not the model.
type Choice struct {
	Next     State
	Interval Interval
}

func (s State) Intraday() bool {
	return (s.State == "learning" || s.State == "relearning") && s.ScheduledDays == 0
}

// At the 04:00 local rollover a day-based review comes due. Use civil date
// arithmetic for DST: a local day is not necessarily 24 elapsed hours.
func StudyStart(now time.Time) time.Time {
	y, m, d := now.Date()
	if now.Hour() < 4 {
		d--
	}
	return time.Date(y, m, d, 4, 0, 0, 0, now.Location())
}
func daysSince(last, now time.Time) int {
	wall := func(t time.Time) time.Time {
		y, m, d := StudyStart(t.In(now.Location())).Date()
		return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	}
	return max(0, int(wall(now).Sub(wall(last))/day))
}

func steps(p Preset) []time.Duration {
	out := make([]time.Duration, len(p.RelearningSteps))
	for i, s := range p.RelearningSteps {
		out[i], _ = time.ParseDuration(s)
	}
	return out
}

// Again resets, Hard stays, Good advances and Easy skips learning. The
// initial Hard delay depends on both the current and the following step.
func stepFor(s State, p Preset, grade int) (string, int, time.Duration) {
	kind, seq := "learning", []time.Duration{time.Minute, 10 * time.Minute}
	if s.State == "review" || s.State == "relearning" {
		if s.State == "review" && grade != 1 {
			return "", 0, 0
		}
		kind, seq = "relearning", steps(p)
	}
	pos := min(s.Step, len(seq)-1)
	// Old Flash Go never persisted the step on a new→Good transition.
	if s.State == "learning" && s.Step == 0 && s.Due.Sub(*s.LastReview) == 10*time.Minute {
		pos = 1
	}
	switch grade {
	case 1:
		pos = 0
	case 2:
		if pos == 0 {
			delay := seq[0] * 3 / 2
			if len(seq) > 1 {
				delay = (seq[0] + seq[1]) / 2
			}
			if delay > day {
				delay = time.Duration(math.Round(float64(delay)/float64(day))) * day
			}
			return kind, 0, delay
		}
	case 3:
		pos++
	case 4:
		return "", 0, 0
	}
	if pos >= len(seq) {
		return "", 0, 0
	}
	return kind, pos, seq[pos]
}

func placeStep(next *State, now time.Time, delay time.Duration, fuzz float64) Interval {
	next.ScheduledDays = 0
	rollover := StudyStart(now).AddDate(0, 0, 1)
	if remaining := rollover.Sub(now); delay >= remaining {
		next.ScheduledDays = 1 + int((delay-remaining)/day)
		next.Due = rollover.AddDate(0, 0, next.ScheduledDays-1).UTC()
		return Describe(time.Duration(next.ScheduledDays) * day)
	}
	// As with Anki's answer buttons, show the unfuzzed step, not the small
	// positive spreading offset applied to the actual due timestamp.
	offset := time.Duration(0)
	if fuzz >= 0 {
		offset = time.Duration(fuzz*float64(min(300, delay/time.Second/4))) * time.Second
	}
	next.Due = now.Add(delay + offset).UTC()
	return Describe(delay)
}

// Choices is the single authority for all four previews and submitted grades.
// Omit cardID only for deterministic, no-fuzz comparisons to Anki test mode.
func Choices(s State, p Preset, now time.Time, cardID string) (map[string]Choice, error) {
	if err := p.Validate(); err != nil {
		return nil, err
	}
	if err := s.Validate(); err != nil {
		return nil, err
	}
	if now.IsZero() || (s.LastReview != nil && now.Before(*s.LastReview)) {
		return nil, errors.New("review time precedes the previous rating")
	}
	elapsed := 0
	if s.LastReview != nil {
		elapsed = daysSince(*s.LastReview, now)
	}
	w, stamp := p.model(), now.UTC()
	fuzz := spread(cardID, s.Reps)
	out := make(map[string]Choice, 4)
	minimum := 1
	for i, name := range grades {
		grade := i + 1
		mem := w.update(s, elapsed, grade)
		next := State{State: "review", Stability: stored(mem.s, 10000), Difficulty: stored(mem.d, 1000), ElapsedDays: elapsed,
			Reps: s.Reps + 1, Lapses: s.Lapses, LastReview: &stamp}
		if s.State == "review" && grade == 1 {
			next.Lapses++
		}
		days := w.interval(mem.s, float32(p.DesiredRetention))
		var interval Interval
		if kind, idx, delay := stepFor(s, p, grade); delay > 0 {
			next.State, next.Step = kind, idx
			interval = placeStep(&next, now, delay, fuzz)
		} else {
			if s.State == "review" {
				minimum = max(minimum, reviewFloor(days, s.ScheduledDays, p.MaximumIntervalDays))
			} else {
				// Graduating delays round to days before spreading.
				days = float32(math.Round(float64(days)))
			}
			next.ScheduledDays = reviewDays(days, minimum, p.MaximumIntervalDays, fuzz)
			next.Due = StudyStart(now).AddDate(0, 0, next.ScheduledDays).UTC()
			interval = Describe(time.Duration(next.ScheduledDays) * day)
			if s.State == "review" {
				minimum = next.ScheduledDays + 1
			}
		}
		if s.State != "review" && grade == 3 {
			// Even when Good advances a step, Easy is beyond the FSRS Good estimate.
			minimum = reviewDays(w.interval(mem.s, float32(p.DesiredRetention)), 1, p.MaximumIntervalDays, fuzz) + 1
		}
		if !next.Due.After(now) {
			return nil, errors.New("invalid next interval")
		}
		if err := next.Validate(); err != nil {
			return nil, err
		}
		out[name] = Choice{next, interval}
	}
	return out, nil
}

func Next(s State, p Preset, rating string, now time.Time) (State, error) {
	choices, err := Choices(s, p, now, "")
	if err != nil {
		return State{}, err
	}
	c, ok := choices[rating]
	if !ok {
		return State{}, errors.New("rating must be again, hard, good or easy")
	}
	return c.Next, nil
}

func Previews(s State, p Preset, now time.Time) (map[string]Interval, error) {
	choices, err := Choices(s, p, now, "")
	if err != nil {
		return nil, err
	}
	previews := make(map[string]Interval, 4)
	for k, v := range choices {
		previews[k] = v.Interval
	}
	return previews, nil
}

// Describe maps a delay to the 15 marks of field-review-interval.js (today
// through day 14). Preserve fractional days even for a one-minute learning step.
func Describe(delay time.Duration) Interval {
	delay = max(delay, 0)
	days := float64(delay) / float64(day)
	it := Interval{Days: days, DotPosition: min(14, int(delay/day))}
	switch {
	case delay == 0:
		it.Label = "Now"
	case delay < time.Hour || (delay < day && delay%time.Hour != 0):
		it.Label = fmt.Sprintf("%d min", max(1, int(math.Round(delay.Minutes()))))
	case delay < day:
		it.Label = fmt.Sprintf("%d hr", delay/time.Hour)
	case delay < 2*day:
		it.Label = "1 day"
	default:
		it.Label = fmt.Sprintf("%d days", delay/day)
	}
	return it
}

// Change only due dates, not memory or history. Explicit batch application
// reuses the previous repetition's deterministic draw and local-day anchor.
func RescheduleAt(s State, p Preset, loc *time.Location, cardID string) (State, error) {
	if err := p.Validate(); err != nil {
		return State{}, err
	}
	if err := s.Validate(); err != nil {
		return State{}, err
	}
	if s.LastReview == nil {
		return s, nil
	}
	last := s.LastReview.In(loc)
	fuzz := spread(cardID, max(0, s.Reps-1))
	switch s.State {
	case "review":
		interval := p.model().interval(float32(s.Stability), float32(p.DesiredRetention))
		s.ScheduledDays = reviewDays(interval, 1, p.MaximumIntervalDays, fuzz)
		s.Due = StudyStart(last).AddDate(0, 0, s.ScheduledDays).UTC()
	case "relearning":
		s.Step = min(s.Step, len(p.RelearningSteps)-1)
		placeStep(&s, last, steps(p)[s.Step], fuzz)
	}
	return s, nil
}

func Reschedule(s State, p Preset) (State, error) { return RescheduleAt(s, p, time.UTC, "") }
