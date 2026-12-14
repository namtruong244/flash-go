package study

import (
	"math"
	"reflect"
	"slices"
	"strconv"
	"testing"
	"time"
)

var instant = time.Date(2026, 12, 13, 14, 22, 0, 0, time.UTC)

func TestPreviewAndSubmissionAgree(t *testing.T) {
	p := DefaultPreset()
	if len(p.Weights) != 21 || p.Weights[0] != 0.212 || p.Weights[20] != 0.1542 {
		t.Fatalf("expected FSRS-6: %v", p.Weights)
	}
	c := New(instant)
	now := instant
	// Exercise all four candidate transitions at each step, not just the
	// chosen one. Replaying the same inputs must not depend on wall time.
	for _, rating := range []string{"again", "hard", "good", "good", "again", "hard", "easy", "good", "again", "good"} {
		preview, err := Previews(c, p, now)
		if err != nil || len(preview) != 4 {
			t.Fatalf("preview for %s: %v", c.State, err)
		}
		for _, candidate := range []string{"again", "hard", "good", "easy"} {
			next, err := Next(c, p, candidate, now)
			delay := next.Due.Sub(now)
			if next.ScheduledDays > 0 {
				delay = time.Duration(next.ScheduledDays) * day
			}
			if err != nil || next.Reps != c.Reps+1 || !next.LastReview.Equal(now) || preview[candidate] != Describe(delay) {
				t.Fatalf("mismatched %s from %s: %+v, %v", candidate, c.State, next, err)
			}
		}
		n, err := Next(c, p, rating, now)
		if err != nil {
			t.Fatal(err)
		}
		replay, _ := Next(c, p, rating, now)
		if !reflect.DeepEqual(n, replay) {
			t.Fatal("nondeterministic result")
		}
		c, now = n, n.Due
	}
	if c.State != "review" || c.Lapses != 2 || c.Reps != 10 {
		t.Fatalf("wrong final state %+v", c)
	}
}

func TestFSRS6IntervalsAndRelearningSteps(t *testing.T) {
	p := DefaultPreset()
	p.RelearningSteps = []string{"7m", "1h", "4h"}
	c := New(instant)
	intervals, err := Previews(c, p, instant)
	if err != nil {
		t.Fatal(err)
	}
	for grade, label := range map[string]string{"again": "1 min", "hard": "6 min", "good": "10 min", "easy": "8 days"} {
		if intervals[grade].Label != label {
			t.Errorf("%s: %+v", grade, intervals[grade])
		}
	}
	if intervals["easy"].DotPosition != 8 || intervals["good"].DotPosition != 0 {
		t.Fatal(intervals)
	}
	c, err = Next(c, p, "easy", instant)
	if err != nil || c.State != "review" || c.Stability != 8.2956 || c.ScheduledDays != 8 {
		t.Fatal(c, err)
	}
	for _, transition := range []struct {
		grade string
		step  int
		delay time.Duration
	}{
		{"again", 0, 7 * time.Minute}, {"good", 1, time.Hour}, {"hard", 1, time.Hour},
		{"again", 0, 7 * time.Minute}, {"good", 1, time.Hour}, {"good", 2, 4 * time.Hour},
	} {
		now := c.Due
		c, err = Next(c, p, transition.grade, now)
		if err != nil || c.Lapses != 1 || c.Step != transition.step || c.Due.Sub(now) != transition.delay || c.State != "relearning" {
			t.Fatalf("after %s: %+v %v", transition.grade, c, err)
		}
	}
	c, err = Next(c, p, "good", c.Due)
	if err != nil || c.State != "review" || c.Step != 0 || c.Reps != 8 {
		t.Fatal(c, err)
	}
}

func TestPresetChangeAndLimits(t *testing.T) {
	p := DefaultPreset()
	c, _ := Next(New(instant), p, "easy", instant)
	p.DesiredRetention = 0.96
	updated, err := Reschedule(c, p)
	if err != nil || !updated.Due.Before(c.Due) || updated.Stability != c.Stability || updated.Reps != c.Reps || !updated.LastReview.Equal(*c.LastReview) {
		t.Fatal(updated, err)
	}
	p.MaximumIntervalDays = 30
	c.Stability = 100000
	preview, err := Previews(c, p, c.Due)
	if err != nil || preview["easy"].Days != 30 || preview["good"].Days > 30 {
		t.Fatal(preview, err)
	}
	if _, err := Next(c, p, "pass", instant); err == nil {
		t.Fatal("unknown rating accepted")
	}
	if _, err := Next(c, p, "easy", instant.Add(-time.Hour)); err == nil {
		t.Fatal("old timestamp accepted")
	}
	for _, step := range []string{"0m", "01m", "1.5m", "-1h", "60s", "1441m", "25h", "1m2s"} {
		p := DefaultPreset()
		p.RelearningSteps = []string{step}
		if p.Validate() == nil {
			t.Errorf("accepted %q", step)
		}
	}
	for _, value := range []float64{0.699, 1, 0, math.NaN()} {
		p := DefaultPreset()
		p.DesiredRetention = value
		if p.Validate() == nil {
			t.Errorf("accepted %v", value)
		}
	}
	for _, change := range []func(*Preset){
		func(p *Preset) { p.NewCardsPerDay = 501 }, func(p *Preset) { p.MaxReviewsPerDay = 0 },
		func(p *Preset) { p.Weights = p.Weights[:18] }, func(p *Preset) { p.Weights[0] = math.Inf(1) },
		func(p *Preset) { p.MaximumIntervalDays = 29 }, func(p *Preset) { p.RelearningSteps = nil },
	} {
		p := DefaultPreset()
		change(&p)
		if p.Validate() == nil {
			t.Fatalf("accepted invalid preset %+v", p)
		}
	}
}

func TestCivilDays(t *testing.T) {
	for date, hours := range map[string]int{"2026-03-08": 23, "2026-11-01": 25} {
		now, _ := time.Parse(time.DateOnly, date)
		a, b, err := DayBounds(now.Add(12*time.Hour), "America/New_York")
		if err != nil || int(b.Sub(a).Hours()) != hours {
			t.Fatal(a, b, err)
		}
	}
	a, b, err := DayBounds(instant, "Asia/Ho_Chi_Minh")
	if err != nil || a.Format(time.RFC3339) != "2026-12-12T17:00:00Z" || b.Format(time.RFC3339) != "2026-12-13T17:00:00Z" {
		t.Fatal(a, b, err)
	}
	if _, _, err := DayBounds(instant, "Bogus/Zone"); err == nil {
		t.Fatal("unknown timezone")
	}
}

func TestQueueOrdersAndFilters(t *testing.T) {
	loc, _ := time.LoadLocation("Asia/Ho_Chi_Minh")
	end := StudyStart(instant.In(loc)).AddDate(0, 0, 1)
	cards := []Candidate{
		{CardID: "n1", FSRS: New(instant), CreatedAt: instant, Status: "active"},
		{CardID: "n2", FSRS: New(instant), CreatedAt: instant.Add(-time.Hour), Status: "active"},
		{CardID: "tomorrow", FSRS: State{State: "review", Due: end}, Status: "active"},
		{CardID: "today", FSRS: State{State: "review", Due: end.Add(-time.Nanosecond)}, Status: "active"},
		{CardID: "soon", FSRS: State{State: "relearning", Due: instant.Add(time.Minute)}, Status: "active"},
		{CardID: "r", FSRS: State{State: "learning", Due: instant}, Status: "active"},
		{CardID: "r", FSRS: State{State: "learning", Due: instant}, Status: "active"},
		{CardID: "trashed", FSRS: New(instant), Status: "trashed"},
		{CardID: "suspended", FSRS: New(instant), Status: "active", Suspended: true},
	}
	opts := DefaultPreset().Remaining(2, 95, false)
	for order, want := range map[string][]string{
		"reviews_first": {"r", "today", "n2", "n1", "soon"},
		"new_first":     {"r", "n2", "n1", "today", "soon"},
		"mixed":         {"r", "n2", "today", "n1", "soon"},
	} {
		opts.Order = order
		got, err := Queue(cards, opts, instant, "Asia/Ho_Chi_Minh")
		if err != nil || !slices.Equal(got, want) {
			t.Fatal(order, got, want, err)
		}
	}
	opts = DefaultPreset().Remaining(4, 99, true)
	got, err := Queue(cards, opts, instant, "UTC")
	if err != nil || !slices.Equal(got, []string{"r", "soon"}) {
		t.Fatal(got, err)
	}
	for i := 0; i < 501; i++ {
		cards = append(cards, Candidate{CardID: strconv.Itoa(i), Status: "active", FSRS: State{State: "review", Due: instant}})
	}
	got, err = Queue(cards, Options{ReviewLimit: 2000, NewLimit: 500}, instant, "UTC")
	if err != nil || len(got) != 500 {
		t.Fatal(len(got), err)
	}
	if _, err := Queue(cards, Options{Order: "unknown"}, instant, "UTC"); err == nil {
		t.Fatal("unexpected order")
	}
}
