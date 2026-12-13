// Package study implements deterministic FSRS-5 scheduling for every Flash Go
// client. No wall clock, database or network access is required by these functions.
package study

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"time"

	fsrs "github.com/open-spaced-repetition/go-fsrs/v3"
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
	p := fsrs.DefaultParam()
	return Preset{DesiredRetention: p.RequestRetention, NewCardsPerDay: 4, MaxReviewsPerDay: 100,
		RelearningSteps: []string{"10m"}, MaximumIntervalDays: int(p.MaximumInterval), Weights: p.W[:]}
}

const day = 24 * time.Hour

var stepFormat = regexp.MustCompile("^[1-9][0-9]{0,3}[mh]$")
var ratings = map[string]fsrs.Rating{"again": fsrs.Again, "hard": fsrs.Hard, "good": fsrs.Good, "easy": fsrs.Easy}
var states = map[string]fsrs.State{"new": fsrs.New, "learning": fsrs.Learning, "review": fsrs.Review, "relearning": fsrs.Relearning}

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
	case p.Weights != nil && len(p.Weights) != 19:
		return errors.New("FSRS-5 requires exactly 19 weights")
	}
	for _, w := range p.Weights {
		if !finite(w) {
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
	if _, ok := states[s.State]; !ok || s.Due.IsZero() {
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

func (p Preset) parameters() fsrs.Parameters {
	params := fsrs.DefaultParam()
	params.RequestRetention = p.DesiredRetention
	params.MaximumInterval = float64(p.MaximumIntervalDays)
	params.EnableFuzz = false
	copy(params.W[:], p.Weights)
	return params
}

// schedule drives both preview and actual submission with the same inputs.
// Instantiate one scheduler per call: go-fsrs stores a mutable seed internally.
func schedule(s State, p Preset, now time.Time) (fsrs.RecordLog, error) {
	if err := p.Validate(); err != nil {
		return nil, err
	}
	if err := s.Validate(); err != nil {
		return nil, err
	}
	if now.IsZero() || (s.LastReview != nil && now.Before(*s.LastReview)) {
		return nil, errors.New("review time precedes the previous rating")
	}
	card := fsrs.Card{
		State: states[s.State], Due: s.Due, Stability: s.Stability, Difficulty: s.Difficulty,
		ElapsedDays: uint64(s.ElapsedDays), ScheduledDays: uint64(s.ScheduledDays),
		Reps: uint64(s.Reps), Lapses: uint64(s.Lapses),
	}
	if s.LastReview != nil {
		card.LastReview = s.LastReview.UTC()
	}
	return fsrs.NewFSRS(p.parameters()).Repeat(card, now.UTC()), nil
}

// transition preserves go-fsrs memory updates even on custom relearning steps.
// Again restarts, Hard repeats, Good advances, and Easy graduates immediately.
func transition(s State, p Preset, card fsrs.Card, rating fsrs.Rating) (State, error) {
	next := State{
		Due: card.Due.UTC(), Stability: card.Stability, Difficulty: card.Difficulty, ElapsedDays: int(card.ElapsedDays),
		ScheduledDays: int(card.ScheduledDays), Reps: int(card.Reps), Lapses: int(card.Lapses), LastReview: &card.LastReview,
	}
	for name, v := range states {
		if v == card.State {
			next.State = name
			break
		}
	}
	if s.State == "relearning" || (s.State == "review" && rating == fsrs.Again) {
		// The assigned preset might have changed since the previous review.
		step := min(s.Step, len(p.RelearningSteps)-1)
		switch rating {
		case fsrs.Again:
			step = 0
		case fsrs.Good:
			step++
		case fsrs.Easy:
			step = len(p.RelearningSteps)
		}
		if step < len(p.RelearningSteps) {
			d, _ := time.ParseDuration(p.RelearningSteps[step]) // validated by schedule
			next.State = "relearning"
			next.Step = step
			next.ScheduledDays = int(d / day)
			next.Due = card.LastReview.Add(d)
		}
	}
	// FSRS separates Hard/Good/Easy dates by at least one day. Honor a
	// learner's maximum even when multiple estimates exceed that ceiling.
	if next.ScheduledDays > p.MaximumIntervalDays {
		next.ScheduledDays = p.MaximumIntervalDays
		next.Due = card.LastReview.Add(time.Duration(next.ScheduledDays) * day)
	}
	if !next.Due.After(card.LastReview) {
		return State{}, errors.New("invalid next interval")
	}
	if err := next.Validate(); err != nil {
		return State{}, err
	}
	return next, nil
}

func Next(s State, p Preset, rating string, now time.Time) (State, error) {
	grade, ok := ratings[rating]
	if !ok {
		return State{}, errors.New("rating must be again, hard, good or easy")
	}
	results, err := schedule(s, p, now)
	if err != nil {
		return State{}, err
	}
	return transition(s, p, results[grade].Card, grade)
}

func Previews(s State, p Preset, now time.Time) (map[string]Interval, error) {
	results, err := schedule(s, p, now)
	if err != nil {
		return nil, err
	}
	out := make(map[string]Interval, 4)
	for name, grade := range ratings {
		next, err := transition(s, p, results[grade].Card, grade)
		if err != nil {
			return nil, err
		}
		out[name] = Describe(next.Due.Sub(now))
	}
	return out, nil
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
		it.Label = fmt.Sprintf("%d min", max(1, int(delay/time.Minute)))
	case delay < day:
		it.Label = fmt.Sprintf("%d hr", delay/time.Hour)
	case delay < 2*day:
		it.Label = "1 day"
	default:
		it.Label = fmt.Sprintf("%d days", delay/day)
	}
	return it
}

// Reschedule changes only the next interval, not memory or review history.
// Invert the FSRS-5 forgetting curve at the new retention target relative to
// last review (not to the time the user happens to edit their preset).
func Reschedule(s State, p Preset) (State, error) {
	if err := p.Validate(); err != nil {
		return State{}, err
	}
	if err := s.Validate(); err != nil {
		return State{}, err
	}
	switch s.State {
	case "review":
		params := p.parameters()
		d := s.Stability / params.Factor * (math.Pow(params.RequestRetention, 1/params.Decay) - 1)
		s.ScheduledDays = int(max(1, min(math.Round(d), params.MaximumInterval)))
		s.Due = s.LastReview.UTC().Add(time.Duration(s.ScheduledDays) * day)
	case "relearning":
		s.Step = min(s.Step, len(p.RelearningSteps)-1)
		d, _ := time.ParseDuration(p.RelearningSteps[s.Step])
		s.ScheduledDays = int(d / day)
		s.Due = s.LastReview.UTC().Add(d)
	}
	return s, nil
}
