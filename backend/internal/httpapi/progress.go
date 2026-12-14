package httpapi

import (
	"math"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/namtruong244/flash-go/backend/internal/study"
)

func scheduleBars(c *call, did string, days int) []M {
	base := localTime(c)
	out := []M{}
	index := map[string]M{}
	for i := 0; i < days; i++ {
		d := base.AddDate(0, 0, i)
		v := M{"date": d.Format(time.DateOnly), "dayLabel": d.Format("Mon"), "count": 0}
		out = append(out, v)
		index[str(v, "date")] = v
	}
	for _, k := range c.s.all("card") {
		if str(k, "status") != "active" || flag(k, "suspended") || !active(c.s.get("deck", str(k, "deckId"))) || (did != "" && did != str(k, "deckId")) {
			continue
		}
		fs := obj(k["fsrs"])
		due := when(fs, "due")
		if str(fs, "state") == "new" || due.IsZero() {
			continue
		}
		key := due.In(base.Location()).Format(time.DateOnly)
		if key < base.Format(time.DateOnly) {
			key = base.Format(time.DateOnly)
		}
		if v := index[key]; v != nil {
			v["count"] = int(num(v, "count")) + 1
		}
	}
	return out
}
func reviewsFor(c *call, did string) []M {
	out := []M{}
	for _, x := range c.s.all("review") {
		if flag(x, "undone") || did != "" && str(x, "deckId") != did {
			continue
		}
		out = append(out, x)
	}
	slices.SortStableFunc(out, func(a, b M) int { return strings.Compare(str(b, "reviewedAt"), str(a, "reviewedAt")) })
	return out
}

// Keep report metadata in read projections. Never write image URLs or mutable
// card text back to the review event stored at grading time.
func reportImage(c *call, n M) string {
	nt := c.s.get("noteType", str(n, "noteTypeId"))
	fields := obj(n["fields"])
	for _, field := range rows(nt["fields"]) {
		if str(field, "type") != "image" {
			continue
		}
		media := c.s.get("media", str(fields, str(field, "fieldId")))
		if flag(media, "complete") && !flag(media, "gc") && str(media, "kind") == "image" && str(media, "publicUrl") != "" {
			return str(media, "publicUrl")
		}
	}
	return ""
}

func describeCard(c *call, m, card M) {
	n := c.s.get("note", str(card, "noteId"))
	nt := c.s.get("noteType", str(card, "noteTypeId"))
	m["primaryText"], m["secondaryText"] = primaryTexts(n, nt)
	m["imageUrl"] = reportImage(c, n)
	m["templateName"] = str(nt, "name")
	for _, tpl := range rows(nt["templates"]) {
		if str(tpl, "templateId") != str(card, "templateId") {
			continue
		}
		// Built-ins call their default template "Forward"; the note
		// type is more useful here (Basic, Type Answer, Cloze, ...).
		if name := str(tpl, "name"); name != "" && name != "Forward" {
			m["templateName"] = name
		}
		if str(tpl, "templateId") == "reverse" && enum(str(nt, "kind"), "basic_reversed", "basic_optional_reversed") {
			m["primaryText"], m["secondaryText"] = m["secondaryText"], m["primaryText"]
		}
		break
	}
}

func difficult(c *call, did string) []M {
	out := []M{}
	for _, id := range difficultQueue(c, did, 500) {
		x := c.s.get("card", id)
		if x == nil {
			continue
		}
		m := cp(x)
		describeCard(c, m, x)
		out = append(out, m)
	}
	return out
}
func progressSummary(c *call) (any, error) {
	q := c.r.URL.Query()
	days := 7
	switch q.Get("range") {
	case "", "7d":
	case "30d":
		days = 30
	case "90d":
		days = 90
	default:
		return nil, bad("Unknown date range.")
	}
	did := q.Get("deckId")
	all := reviewsFor(c, did)
	today := localTime(c)
	dates := map[string]int{}
	again, recall, dur := 0, 0, 0
	start := today.AddDate(0, 0, 1-days).Format(time.DateOnly)
	for _, r := range all {
		d := str(r, "localDate")
		if d == "" {
			d = when(r, "reviewedAt").In(today.Location()).Format(time.DateOnly)
		}
		dates[d]++
		if d < start {
			continue
		}
		dur += int(num(r, "durationMs"))
		if str(r, "rating") == "again" {
			again++
		} else {
			recall++
		}
	}
	bars := []M{}
	for i := days - 1; i >= 0; i-- {
		d := today.AddDate(0, 0, -i)
		key := d.Format(time.DateOnly)
		bars = append(bars, M{"date": key, "label": d.Format("Jan 2"), "count": dates[key], "isToday": i == 0})
	}
	rate := 0
	if recall+again > 0 {
		rate = int(math.Round(100 * float64(recall) / float64(recall+again)))
	}
	streak := 0
	d := today
	if dates[d.Format(time.DateOnly)] == 0 {
		d = d.AddDate(0, 0, -1)
	}
	for dates[d.Format(time.DateOnly)] > 0 {
		streak++
		d = d.AddDate(0, 0, -1)
	}
	return M{"rangeLabel": "Last " + strconv.Itoa(days) + " days", "reviews": recall + again, "recallRatePercent": rate, "studyTimeMinutes": dur / 60000, "streakDays": streak, "recalledCount": recall, "againCount": again, "dailyBars": bars, "explore": M{"reviewsTodayCount": dates[today.Format(time.DateOnly)], "dueTomorrowCount": num(scheduleBars(c, did, 2)[1], "count"), "difficultTodayCount": len(difficult(c, did))}}, nil
}
func reviewHistory(c *call) (any, error) {
	q := c.r.URL.Query()
	rr := reviewsFor(c, q.Get("deckId"))
	if day := q.Get("date"); day != "" {
		if _, e := time.Parse(time.DateOnly, day); e != nil {
			return nil, bad("Use YYYY-MM-DD for the review date.")
		}
		rr = slices.DeleteFunc(rr, func(m M) bool { return str(m, "localDate") != day })
	}
	list, next, e := page(rr, "reviewEventId", q.Get("cursor"), limit(c.r, 20, 50))
	for i, r := range list {
		list[i] = cp(r)
		list[i]["imageUrl"] = reportImage(c, c.s.get("note", str(r, "noteId")))
	}
	return M{"reviews": list, "total": len(rr), "nextCursor": next}, e
}
func timeline(c *call) (any, error) {
	key := param(c.r, "cardId")
	card := c.s.get("card", key)
	if card == nil {
		return nil, missing("Card")
	}
	rs := []M{}
	for _, r := range reviewsFor(c, "") {
		if str(r, "cardId") == key {
			rs = append(rs, r)
		}
	}
	d := c.s.get("deck", str(card, "deckId"))
	out := M{"cardId": key, "deckId": card["deckId"], "reviews": rs, "preset": presetView(c.s.get("preset", str(d, "fsrsPresetId")))}
	describeCard(c, out, card)
	if n := c.s.get("note", str(card, "noteId")); n != nil && str(n, "status") != "trashed" && str(d, "status") != "trashed" {
		out["noteId"] = n["noteId"]
		if !flag(card, "suspended") && active(d) && active(card) && len(rs) > 0 {
			if due := when(obj(card["fsrs"]), "due"); !due.IsZero() {
				out["due"] = stamp(due)
			}
		}
	}
	return out, nil
}
func presetView(p M) M {
	if str(p, "presetId") != "everyday" {
		return p
	}
	view := cp(p)
	var current study.Preset
	if into(p, &current) == nil {
		view["weights"] = current.Effective(true).Weights
	}
	return view
}
func presetSave(c *call, update bool) (any, error) {
	seed(c)
	k := param(c.r, "presetId")
	base := study.DefaultPreset()
	name := strings.TrimSpace(str(c.in, "name"))
	if update {
		old := c.s.get("preset", k)
		if old == nil {
			return nil, missing("Preset")
		}
		_ = into(presetView(old), &base)
		if name == "" {
			name = str(old, "name")
		}
	} else {
		k = id()
		if clone := str(c.in, "cloneFromPresetId"); clone != "" {
			old := c.s.get("preset", clone)
			if old == nil {
				return nil, missing("Preset")
			}
			_ = into(presetView(old), &base)
		}
	}
	if !textLimit(name, 60) {
		return nil, bad("Enter a preset name.")
	}
	for _, k := range []string{"desiredRetention", "newCardsPerDay", "maxReviewsPerDay", "relearningSteps"} {
		if _, ok := c.in[k]; !ok {
			return nil, bad(k + " is required.")
		}
	}
	if e := into(c.in, &base); e != nil {
		return nil, bad("Invalid FSRS inputs.")
	}
	if e := base.Validate(); e != nil {
		return nil, bad(e.Error())
	}
	base = base.Effective(k == "everyday")
	out := asMap(base)
	out["presetId"] = k
	out["name"] = name
	c.s.set("preset", k, out)
	if did := str(c.in, "applyToDeckId"); did != "" {
		d := c.s.get("deck", did)
		if !active(d) {
			return nil, missing("Deck")
		}
		d["fsrsPresetId"] = k
	}
	out["isDefault"] = k == "everyday"
	count := 0
	if flag(c.in, "applyToExistingNow") {
		for _, card := range c.s.all("card") {
			d := c.s.get("deck", str(card, "deckId"))
			if str(d, "fsrsPresetId") != k || str(d, "status") == "trashed" || str(card, "status") != "active" {
				continue
			}
			var f study.State
			if e := into(card["fsrs"], &f); e != nil {
				return nil, e
			}
			n, e := study.RescheduleAt(f, base, studyLocation(c), str(card, "cardId"))
			if e != nil {
				return nil, bad(e.Error())
			}
			card["fsrs"] = asMap(n)
			count++
		}
	}
	response := cp(out)
	response["rescheduledCount"] = count
	return response, nil
}
func trashList(c *call) (any, error) {
	all := []M{}
	// Count only cards that will actually return with each object. A separately
	// trashed note must be restored separately, including inside a trashed deck.
	noteCounts, deckCounts := map[string]int{}, map[string]int{}
	for _, card := range c.s.all("card") {
		switch str(card, "status") {
		case "active":
			deckCounts[str(card, "deckId")]++
		case "trashed":
			noteCounts[str(card, "noteId")]++
		}
	}

	for _, typ := range []string{"deck", "note"} {
		for _, m := range c.s.all(typ) {
			if str(m, "status") != "trashed" || !when(m, "purgeAt").After(c.now) {
				continue
			}
			o := cp(m)
			o["entityType"] = typ
			o["id"] = str(m, typ+"Id")
			o["name"] = str(m, "name")
			did := str(m, "deckId")
			deck := c.s.get("deck", did)
			o["deckName"] = str(deck, "name")
			if typ == "note" {
				o["name"], _ = primaryTexts(m, c.s.get("noteType", str(m, "noteTypeId")))
				o["cardCount"] = noteCounts[str(m, "noteId")]
				o["imageUrl"] = reportImage(c, m)
			} else {
				o["cardCount"] = deckCounts[did]
			}
			if str(o, "imageUrl") == "" {
				if media := c.s.get("media", str(deck, "coverMediaId")); flag(media, "complete") && !flag(media, "gc") && str(media, "kind") == "image" {
					o["imageUrl"] = str(media, "publicUrl")
				}
			}
			o["daysRemaining"] = int(math.Ceil(when(m, "purgeAt").Sub(c.now).Hours() / 24))
			all = append(all, o)
		}
	}
	slices.SortStableFunc(all, func(a, b M) int { return strings.Compare(str(b, "deletedAt"), str(a, "deletedAt")) })
	return M{"items": all}, nil
}
func trashRestore(c *call) (any, error) {
	typ, k := param(c.r, "entityType"), param(c.r, "id")
	if !enum(typ, "deck", "note") {
		return nil, missing("Trash item")
	}
	m := c.s.get(typ, k)
	if str(m, "status") != "trashed" || !when(m, "purgeAt").After(c.now) {
		return nil, missing("Trash item")
	}
	if typ == "note" {
		d := c.s.get("deck", str(m, "deckId"))
		if d == nil || str(d, "status") == "trashed" {
			return nil, conflict("Restore the parent deck first.")
		}
	}
	prev := str(m, "previousStatus")
	if prev != "archived" {
		prev = "active"
	}
	m["status"] = prev
	m["updatedAt"] = stamp(c.now)
	for _, k := range []string{"previousStatus", "deletedAt", "purgeAt", "ttl"} {
		delete(m, k)
	}
	if typ == "note" {
		changeCards(c, m)
	} else {
		markDeckCards(c, k, prev == "active")
	}
	return M{}, nil
}
func markDeckCards(c *call, did string, enabled bool) { markDeckQueue(c, did, enabled) }

func (s *Server) progressRoutes(r chi.Router) {
	r.Get("/progress/summary", s.handle(200, progressSummary))
	r.Get("/progress/history", s.handle(200, reviewHistory))
	r.Get("/progress/difficult", s.handle(200, func(c *call) (any, error) { return M{"cards": difficult(c, c.r.URL.Query().Get("deckId"))}, nil }))
	r.Get("/progress/upcoming", s.handle(200, func(c *call) (any, error) {
		n := 14
		if v := c.r.URL.Query().Get("days"); v != "" {
			parsed, e := strconv.Atoi(v)
			if e != nil || parsed < 7 || parsed > 30 {
				return nil, bad("Upcoming range must be 7–30 days.")
			}
			n = parsed
		}
		id := c.r.URL.Query().Get("deckId")
		out := []M{}
		for _, d := range c.s.all("deck") {
			did := str(d, "deckId")
			if !active(d) || (id != "" && did != id) {
				continue
			}
			count := num(scheduleBars(c, did, 2)[1], "count")
			if count > 0 {
				out = append(out, M{"deckId": did, "deckName": d["name"], "count": count})
			}
		}
		return M{"days": scheduleBars(c, id, n), "tomorrowByDeck": out}, nil
	}))
	r.Get("/progress/cards/{cardId}/timeline", s.handle(200, timeline))
	r.Get("/fsrs-presets", s.handle(200, func(c *call) (any, error) {
		seed(c)
		presets := c.s.all("preset")
		for i, p := range presets {
			presets[i] = presetView(p)
		}
		return M{"presets": presets}, nil
	}))
	r.Post("/fsrs-presets", s.handle(201, s.savePreset(false)))
	r.Put("/fsrs-presets/{presetId}", s.handle(200, s.savePreset(true)))
	r.Get("/trash", s.handle(200, trashList))
	r.Post("/trash/{entityType}/{id}/restore", s.handle(200, trashRestore))
}
