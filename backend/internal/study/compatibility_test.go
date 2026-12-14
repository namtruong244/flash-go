package study

import (
	legacy "github.com/open-spaced-repetition/go-fsrs/v3"
	"math"
	"reflect"
	"slices"
	"testing"
	"time"
)

func TestParameterMigrationAndLegacyStep(t *testing.T) {
	p := DefaultPreset()
	prior := legacy.DefaultWeights()
	p.Weights = prior[:]
	if !slices.Equal(p.Effective(true).Weights, defaultWeights) || len(p.Weights) != 19 {
		t.Fatal("default upgrade overwrote the saved preset")
	}
	if p.model()[20] != .5 {
		t.Fatal("custom clone of stock FSRS-5 parameters was silently upgraded")
	}
	p.Weights = slices.Clone(p.Weights)
	p.Weights[0] = .455
	before := slices.Clone(p.Weights)
	w := p.model()
	if w[19] != 0 || w[20] != .5 || w[0] != .455 || !slices.Equal(before, p.Weights) {
		t.Fatal("lost legacy parameters", w)
	}
	custom, _ := Next(New(instant), p, "again", instant)
	if custom.Stability != .455 {
		t.Fatal("ignored 19-weight preset", custom)
	}
	for _, n := range []int{1, 18, 20, 22} {
		p.Weights = make([]float64, n)
		if _, err := Choices(New(instant), p, instant, ""); err == nil {
			t.Fatal("bad parameter length accepted", n)
		}
	}
	p = DefaultPreset()
	p.Weights[20] = math.Inf(1)
	if p.Validate() == nil {
		t.Fatal("accepted non-finite decay")
	}
	old := State{State: "learning", LastReview: &instant, Due: instant.Add(10 * time.Minute), Stability: 3.173, Difficulty: 5.282, Reps: 1}
	next, err := Next(old, DefaultPreset(), "good", old.Due)
	if err != nil || next.State != "review" || next.Reps != 2 || old.Step != 0 {
		t.Fatal("lost in-flight legacy step", next, err)
	}
}

func TestStudyRolloverAndSpread(t *testing.T) {
	zone, _ := time.LoadLocation("Asia/Ho_Chi_Minh")
	now := time.Date(2026, 11, 12, 3, 59, 0, 0, zone)
	choices, err := Choices(New(now), DefaultPreset(), now, "test")
	if err != nil {
		t.Fatal(err)
	}
	again := choices["again"]
	if again.Next.ScheduledDays != 1 || !again.Next.Due.Equal(now.Add(time.Minute)) || again.Interval.Label != "1 day" || again.Next.Intraday() {
		t.Fatal(again)
	}
	follow, _ := Next(again.Next, DefaultPreset(), "good", again.Next.Due.In(zone))
	if follow.ElapsedDays != 1 || follow.Step != 1 || !follow.Intraday() {
		t.Fatal(follow)
	}
	for _, zone := range []string{"America/New_York", "Europe/Berlin"} {
		loc, _ := time.LoadLocation(zone)
		for _, date := range []time.Time{time.Date(2026, 3, 7, 12, 0, 0, 0, loc), time.Date(2026, 10, 24, 12, 0, 0, 0, loc)} {
			next, err := Next(New(date), DefaultPreset(), "easy", date)
			if err != nil || next.Due.In(loc).Hour() != 4 || daysSince(date, next.Due.In(loc)) != 8 {
				t.Fatal("wrong rollover", zone, date, next)
			}
		}
	}
	for _, id := range []string{"a", "b", "c"} {
		one, _ := Choices(New(instant), DefaultPreset(), instant, id)
		two, _ := Choices(New(instant), DefaultPreset(), instant, id)
		if !reflect.DeepEqual(one, two) {
			t.Fatal("seed drift")
		}
		hard := one["hard"]
		if hard.Interval.Days*86400 != 330 || hard.Next.Due.Before(instant.Add(330*time.Second)) || !hard.Next.Due.Before(instant.Add(412*time.Second)) {
			t.Fatal(hard)
		}
		if d := one["easy"].Next.ScheduledDays; d < 6 || d > 10 {
			t.Fatal(d)
		}
	}
}

func TestLearnerPriorityAndDailyBudget(t *testing.T) {
	p := DefaultPreset()
	p.MaxReviewsPerDay = 2
	at := instant
	cards := []Candidate{
		{CardID: "new", Status: "active", FSRS: New(at)},
		{CardID: "ready", Status: "active", FSRS: State{State: "learning", Due: at}},
		{CardID: "day", Status: "active", FSRS: State{State: "relearning", Due: at, ScheduledDays: 1}},
		{CardID: "future", Status: "active", FSRS: State{State: "learning", Due: at.Add(LearnAhead + time.Second)}},
		{CardID: "boundary", Status: "active", FSRS: State{State: "learning", Due: at.Add(LearnAhead)}},
		{CardID: "review", Status: "active", FSRS: State{State: "review", Due: at.Add(-day)}},
	}
	for spent, want := range [][]string{{"ready", "review", "day", "boundary"}, {"ready", "day", "boundary"}, {"ready", "boundary"}} {
		got, err := Queue(cards, p.Remaining(spent, 0, false), at, "UTC")
		if err != nil || !slices.Equal(got, want) {
			t.Fatalf("spent=%d got=%v err=%v", spent, got, err)
		}
	}
}
