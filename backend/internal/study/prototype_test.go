package study

import (
	"reflect"
	"testing"
	"time"
)

// Page 06's example ratings use these delays. The design's 15 positions
// are a scale, not fixed FSRS intervals for every card.
func TestReviewIntervalPrototype(t *testing.T) {
	for _, example := range []struct {
		delay time.Duration
		label string
		mark  int
	}{
		{10 * time.Minute, "10 min", 0},
		{2 * day, "2 days", 2},
		{5 * day, "5 days", 5},
		{14 * day, "14 days", 14},
		{36500 * day, "36500 days", 14},
	} {
		got := Describe(example.delay)
		if got.Label != example.label || got.DotPosition != example.mark || got.Days != example.delay.Hours()/24 {
			t.Errorf("unexpected interval for %v: %+v", example.delay, got)
		}
	}
}

// Page 09 · FSRS scheduling and New FSRS Preset. A shorter preset should
// not reset a card's history or allow an overdue relearning timer to drift.
func TestApplyExistingPresetOnActiveRelearningStep(t *testing.T) {
	p := DefaultPreset()
	if p.DesiredRetention != .9 || p.NewCardsPerDay != 4 || p.MaxReviewsPerDay != 100 || p.MaximumIntervalDays != 36500 || !reflect.DeepEqual(p.RelearningSteps, []string{"10m"}) {
		t.Fatal("unexpected Everyday defaults", p)
	}
	p.RelearningSteps = []string{"5m", "20m", "1h"}
	c := New(instant)
	for _, grade := range []string{"easy", "again", "good", "good"} {
		var err error
		c, err = Next(c, p, grade, c.Due)
		if err != nil {
			t.Fatal(err)
		}
	}
	if c.State != "relearning" || c.Step != 2 {
		t.Fatal(c)
	}
	for _, step := range []string{"1440m", "24h"} {
		p.RelearningSteps = []string{step}
		changed, err := Reschedule(c, p)
		if err != nil {
			t.Fatal(err)
		}
		want := c
		want.Step = 0
		want.ScheduledDays = 1
		want.Due = StudyStart(*c.LastReview).AddDate(0, 0, 1).UTC()
		if !reflect.DeepEqual(changed, want) {
			t.Fatalf("got %+v, want %+v", changed, want)
		}
		graduated, err := Next(changed, p, "good", changed.Due)
		if err != nil || graduated.State != "review" || graduated.ElapsedDays != 1 || graduated.Lapses != c.Lapses {
			t.Fatal(graduated, err)
		}
	}
}

func TestDayBoundsAroundMidnightTransitions(t *testing.T) {
	for _, tc := range []struct {
		zone, when, start, end string
	}{
		{"America/Sao_Paulo", "2018-11-03T15:00:00Z", "2018-11-03T03:00:00Z", "2018-11-04T03:00:00Z"},
		{"America/Sao_Paulo", "2018-11-04T15:00:00Z", "2018-11-04T03:00:00Z", "2018-11-05T02:00:00Z"},
		{"Pacific/Apia", "2011-12-29T15:00:00Z", "2011-12-29T10:00:00Z", "2011-12-30T10:00:00Z"},
		{"Asia/Amman", "2021-10-29T12:00:00Z", "2021-10-28T21:00:00Z", "2021-10-29T22:00:00Z"},
	} {
		now, err := time.Parse(time.RFC3339, tc.when)
		if err != nil {
			t.Fatal(err)
		}
		a, b, err := DayBounds(now, tc.zone)
		if err != nil || a.Format(time.RFC3339) != tc.start || b.Format(time.RFC3339) != tc.end {
			t.Errorf("%s %s: %v to %v, %v", tc.zone, tc.when, a, b, err)
		}
	}
}
