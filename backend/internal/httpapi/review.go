package httpapi

import (
	"cmp"
	"errors"
	"maps"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/namtruong244/flash-go/backend/internal/study"
)

func (s *Server) reviewRoutes(r chi.Router) {
	r.Get("/study/today", s.handle(200, studyToday))
	r.Post("/study/sessions", s.handle(201, startReview))
	r.Get("/study/sessions/{sessionId}", s.handle(200, resumeReview))
	r.Post("/study/sessions/{sessionId}/pause", s.handle(200, pauseReview))
	r.Post("/study/sessions/{sessionId}/reviews", s.handle(200, submitReview))
	r.Post("/study/sessions/{sessionId}/undo", s.handle(200, undoReview))
	r.Put("/cards/{cardId}/bookmark", s.handle(200, bookmarkCard))
}

func studyLocation(c *call) *time.Location { return localTime(c).Location() }

func studyPreset(c *call, d M) study.Preset {
	p := study.DefaultPreset()
	if data := c.s.get("preset", str(d, "fsrsPresetId")); data != nil {
		if err := into(data, &p); err != nil {
			return study.Preset{}
		}
	}
	return p.Effective(str(d, "fsrsPresetId") == "everyday")
}

// Review logs stay on the original civil date for progress and undo.
// Scheduling limits instead roll over at 04:00 in the learner's time zone.
// Counting immutable attempts also works for legacy and cross-session steps.
func studyOptions(c *call, d M) study.Options {
	start := study.StudyStart(localTime(c))
	introduced, reviewed := 0, 0
	for _, log := range c.s.by["review"] {
		if str(log, "deckId") != str(d, "deckId") || flag(log, "undone") || when(log, "reviewedAt").Before(start) {
			continue
		}
		prev := obj(log["prevFsrs"])
		switch str(prev, "state") {
		case "new":
			introduced++
		case "review":
			reviewed++
		case "learning", "relearning":
			if num(prev, "scheduledDays") > 0 {
				reviewed++
			}
		}
	}
	return studyPreset(c, d).Remaining(introduced, reviewed, flag(profile(c), "autoPlayAudio"))
}

// eligibleForStudy must be checked at both session start and submission.
// Another client may archive a deck or trash, move or suspend a note.
func eligibleForStudy(c *call, card M, deckID string) bool {
	if !active(card) || flag(card, "suspended") || (deckID != "" && str(card, "deckId") != deckID) {
		return false
	}
	note := c.s.get("note", str(card, "noteId"))
	return active(note) && !flag(note, "suspended") && str(card, "deckId") == str(note, "deckId") && active(c.s.get("deck", str(card, "deckId")))
}

func studyCandidates(c *call, d M) []study.Candidate {
	var candidates []study.Candidate
	for _, card := range c.s.by["card"] {
		if !eligibleForStudy(c, card, str(d, "deckId")) {
			continue
		}
		f := obj(card["fsrs"])
		candidates = append(candidates, study.Candidate{CardID: str(card, "cardId"), Status: "active", CreatedAt: when(card, "createdAt"),
			FSRS: study.State{State: str(f, "state"), Due: when(f, "due"), ScheduledDays: int(num(f, "scheduledDays"))}})
	}
	return candidates
}

func studyCounts(c *call, d M) (due, newCards int) {
	if !active(d) {
		return 0, 0
	}
	ids, _ := study.Queue(studyCandidates(c, d), studyOptions(c, d), c.now, studyLocation(c).String())
	for _, id := range ids {
		if str(obj(c.s.get("card", id)["fsrs"]), "state") == "new" {
			newCards++
		} else {
			due++
		}
	}
	return due, newCards
}

func studyToday(c *call) (any, error) {
	now := localTime(c)
	today := now.Format(time.DateOnly)
	tomorrow := now.AddDate(0, 0, 1).Format(time.DateOnly)
	decks := []M{}
	for _, d := range c.s.all("deck") {
		if active(d) {
			decks = append(decks, deckResponse(c, d))
		}
	}
	ready := func(d M) int { return int(num(d, "dueTodayCount") + num(d, "newTodayCount")) }
	slices.SortStableFunc(decks, func(a, b M) int { return cmp.Compare(ready(b), ready(a)) })
	var resume M
	for _, session := range c.s.all("session") {
		if !enum(str(session, "status"), "active", "paused") {
			continue
		}
		if resume != nil && !when(session, "updatedAt").After(when(resume, "updatedAt")) {
			continue
		}
		ids, idx := liveQueue(c, session)
		if idx >= len(ids) {
			continue
		}
		resume = M{"sessionId": session["sessionId"], "deckId": session["deckId"], "deckName": reviewDeckName(c, session),
			"totalCards": len(ids), "currentIndex": idx, "reviewedCount": session["reviewedCount"], "updatedAt": session["updatedAt"]}
	}
	var primary M
	if len(decks) > 0 {
		if resume != nil {
			if i := slices.IndexFunc(decks, func(d M) bool { return str(d, "deckId") == str(resume, "deckId") }); i > 0 {
				decks[i], decks[0] = decks[0], decks[i]
			}
		}
		primary = decks[0]
		decks = decks[1:]
	}
	status := "caught_up"
	if resume != nil {
		status = "resume"
	} else if ready(primary) > 0 {
		status = "ready"
	}
	dueTomorrow := 0
	for _, card := range c.s.by["card"] {
		fs := obj(card["fsrs"])
		if str(fs, "state") != "new" && eligibleForStudy(c, card, "") && when(fs, "due").In(now.Location()).Format(time.DateOnly) == tomorrow {
			dueTomorrow++
		}
	}
	stats := c.s.get("daily", today+"#ALL")
	streak := 0
	date := now
	if num(stats, "reviews") == 0 {
		date = date.AddDate(0, 0, -1)
	}
	for num(c.s.get("daily", date.Format(time.DateOnly)+"#ALL"), "reviews") > 0 {
		streak++
		date = date.AddDate(0, 0, -1)
	}
	return M{"state": status, "dateLabel": now.Format("Monday, 2 January"), "resumableSession": resume,
		"primaryDeck": primary, "otherDecks": decks,
		"todayStats": M{"reviewed": num(stats, "reviews"), "totalGoalCards": num(profile(c), "dailyGoalMinutes") * 6,
			"studyTimeMs": num(stats, "studyTimeMs"), "currentStreakDays": streak, "dueTomorrowCount": dueTomorrow}}, nil
}

func reviewDeckName(c *call, sess M) string {
	if str(sess, "mode") == "difficult_practice" {
		return "Difficult cards"
	}
	return str(c.s.get("deck", str(sess, "deckId")), "name")
}

func difficultQueue(c *call, deckID string, limit int) []string {
	today := localTime(c).Format(time.DateOnly)
	logs := c.s.all("review")
	slices.SortStableFunc(logs, func(a, b M) int { return when(b, "reviewedAt").Compare(when(a, "reviewedAt")) })
	ids := []string{}
	seen := map[string]bool{}
	for _, log := range logs {
		if len(ids) >= min(500, limit) {
			break
		}
		cid := str(log, "cardId")
		if seen[cid] || flag(log, "undone") || str(log, "localDate") != today || str(log, "rating") != "again" {
			continue
		}
		if eligibleForStudy(c, c.s.get("card", cid), deckID) {
			ids = append(ids, cid)
			seen[cid] = true
		}
	}
	return ids
}

func startReview(c *call) (any, error) {
	mode, did := str(c.in, "mode"), str(c.in, "deckId")
	if !enum(mode, "deck_review", "difficult_practice") {
		return nil, bad("Choose deck_review or difficult_practice.")
	}
	d := c.s.get("deck", did)
	if (mode == "deck_review" || did != "") && !active(d) {
		return nil, bad("Select an active deck.")
	}
	opts := studyOptions(c, d)
	if mode == "difficult_practice" {
		opts.ReviewLimit = 500
		opts.NewLimit = 0
	}
	for _, k := range []string{"order", "reviewLimit", "newLimit", "autoPlayAudio"} {
		if value, ok := c.in[k]; ok && value == nil {
			return nil, bad(k + " cannot be null.")
		}
	}
	if err := into(c.in, &opts); err != nil || opts.Order == "" {
		return nil, bad("Invalid session options.")
	}
	if err := opts.Validate(); err != nil {
		return nil, bad(err.Error())
	}
	opts.OverrideDaily = c.in["newLimit"] != nil
	opts.ExcludeLearning = c.in["reviewLimit"] != nil && opts.ReviewLimit == 0
	var ids []string
	if mode == "difficult_practice" {
		ids = difficultQueue(c, did, opts.ReviewLimit)
	} else {
		var err error
		ids, err = study.Queue(studyCandidates(c, d), opts, c.now, studyLocation(c).String())
		if err != nil {
			return nil, bad(err.Error())
		}
	}
	if len(ids) == 0 {
		return nil, conflict("No cards match these study options.")
	}
	for _, old := range c.s.by["session"] {
		if str(old, "deckId") == did && str(old, "mode") == mode && str(old, "status") == "paused" {
			old["status"] = "abandoned"
			old["updatedAt"] = stamp(c.now)
			old["ttl"] = c.now.AddDate(0, 0, 30).Unix()
		}
	}
	sid := id()
	session := M{"sessionId": sid, "mode": mode, "deckId": nil, "options": asMap(opts), "status": "active", "cardIds": ids,
		"currentIndex": 0, "reviewedCount": 0, "studyTimeMs": 0, "ratingCounts": M{"again": 0, "hard": 0, "good": 0, "easy": 0},
		"againCardIds": []string{}, "stepEvents": M{}, "lastReviewEventId": nil, "startedAt": stamp(c.now), "updatedAt": stamp(c.now)}
	if did != "" {
		session["deckId"] = did
	}
	c.s.set("session", sid, session)
	return preloadedReview(c, session)
}

// A pending step is tied to the specific review that produced it, including
// when the rating was Hard or Good. Legacy sessions tracked only Again.
func trackedStep(sess M, cid string) string {
	if token := str(obj(sess["stepEvents"]), cid); token != "" {
		return token
	}
	if sess["stepEvents"] == nil && slices.Contains(stringsOf(sess["againCardIds"]), cid) {
		return "legacy"
	}
	return ""
}

func validStep(c *call, sess, card M) bool {
	event := str(card, "lastReviewEventId")
	want := trackedStep(sess, str(card, "cardId"))
	log := c.s.get("review", event)
	return (want == event || want == "legacy") && (flag(log, "requeued") || flag(log, "intraday")) && !flag(log, "undone") &&
		str(log, "sessionId") == str(sess, "sessionId") && maps.Equal(obj(card["fsrs"]), obj(log["nextFsrs"]))
}

func queueDue(c *call, sess, card M) time.Time {
	f := obj(card["fsrs"])
	if !enum(str(f, "state"), "learning", "relearning") || num(f, "scheduledDays") != 0 {
		return time.Time{}
	}
	if validStep(c, sess, card) {
		if d := when(c.s.get("review", str(card, "lastReviewEventId")), "queueDue"); !d.IsZero() {
			return d
		}
		return when(f, "due")
	}
	// An explicit Difficult practice selection starts in its selected order.
	if str(sess, "mode") == "difficult_practice" {
		return time.Time{}
	}
	return when(f, "due")
}

func inWindow(c *call, due time.Time) bool {
	return !due.After(c.now.Add(study.LearnAhead)) && due.Before(study.StudyStart(localTime(c)).AddDate(0, 0, 1))
}

// Keep a unique ID per preloaded card and a settled prefix. Refresh the
// intraday priority on each answer and resume. A long step can leave that
// prefix while the rest of this session is still running, never after it
// completes. No other server session can resurrect an obsolete step.
func liveQueue(c *call, sess M) ([]string, int) {
	var settled, main, learning []string
	due := map[string]time.Time{}
	idx := int(num(sess, "currentIndex"))
	for i, cid := range stringsOf(sess["cardIds"]) {
		card := c.s.get("card", cid)
		if !eligibleForStudy(c, card, str(sess, "deckId")) {
			continue
		}
		if str(sess, "status") == "completed" {
			settled = append(settled, cid)
			continue
		}
		tracked := trackedStep(sess, cid) != ""
		if tracked && !validStep(c, sess, card) {
			if i < idx {
				settled = append(settled, cid)
			}
			continue
		}
		if i < idx && !tracked {
			settled = append(settled, cid)
			continue
		}
		at := queueDue(c, sess, card)
		if at.IsZero() {
			main = append(main, cid)
			continue
		}
		if !inWindow(c, at) {
			if tracked {
				settled = append(settled, cid)
			}
			continue
		}
		due[cid] = at
		learning = append(learning, cid)
	}
	slices.SortStableFunc(learning, func(a, b string) int { return due[a].Compare(due[b]) })
	split := 0
	for split < len(learning) && !due[learning[split]].After(c.now) {
		split++
	}
	return slices.Concat(settled, learning[:split], main, learning[split:]), len(settled)
}

// Avoid consecutive presentations of the same learner if a second one
// is already available in the collapsed queue. Only the queue timestamp
// changes; the card retains its real due time.
func placeRetry(c *call, sess M, remaining []string, due time.Time) time.Time {
	var earliest time.Time
	for _, id := range remaining {
		next := queueDue(c, sess, c.s.get("card", id))
		if next.IsZero() {
			return due // untouched main-queue work remains
		}
		if earliest.IsZero() || next.Before(earliest) {
			earliest = next
		}
	}
	if !earliest.IsZero() && !earliest.Before(due) && earliest.Add(time.Second).Before(c.now.Add(study.LearnAhead)) && inWindow(c, earliest.Add(time.Second)) {
		return earliest.Add(time.Second)
	}
	return due
}
func completeReview(c *call, sess M) {
	sess["status"] = "completed"
	sess["completedAt"] = stamp(c.now)
	sess["ttl"] = c.now.AddDate(0, 0, 30).Unix()
}

func resumeReview(c *call) (any, error) {
	sess := c.s.get("session", param(c.r, "sessionId"))
	if sess == nil {
		return nil, missing("Study session")
	}
	if str(sess, "status") == "abandoned" {
		return nil, conflict("This session has been replaced.")
	}
	ids, index := liveQueue(c, sess)
	if str(sess, "status") != "completed" {
		if index == len(ids) {
			completeReview(c, sess)
		} else {
			sess["status"] = "active"
		}
		sess["updatedAt"] = stamp(c.now)
	}
	sess["cardIds"], sess["currentIndex"] = ids, index
	return preloadedReview(c, sess)
}

func pauseReview(c *call) (any, error) {
	sess := c.s.get("session", param(c.r, "sessionId"))
	if sess == nil {
		return nil, missing("Study session")
	}
	if !enum(str(sess, "status"), "active", "paused") {
		return nil, conflict("This session can no longer be paused.")
	}
	if v, present := c.in["studyTimeMs"]; present {
		ms, ok := v.(float64)
		if !ok || ms < 0 || ms > 1<<53-1 || math.Trunc(ms) != ms {
			return nil, bad("Invalid elapsed study time.")
		}
		sess["studyTimeMs"] = max(ms, num(sess, "studyTimeMs"))
	}
	sess["status"] = "paused"
	sess["updatedAt"] = stamp(c.now)
	return M{"status": "paused", "currentIndex": sess["currentIndex"]}, nil
}

func preloadedReview(c *call, sess M) (M, error) {
	ids := stringsOf(sess["cardIds"])
	siblings := map[string]int{}
	for _, card := range c.s.by["card"] {
		if active(card) {
			siblings[str(card, "noteId")]++
		}
	}
	cards := make([]M, 0, len(ids))
	for _, cid := range ids {
		card := c.s.get("card", cid)
		item, err := reviewContent(c, sess, card, siblings[str(card, "noteId")])
		if err != nil {
			return nil, err
		}
		cards = append(cards, item)
	}
	out := cp(sess)
	delete(out, "cardIds")
	delete(out, "stepEvents")
	delete(out, "undoQueue")
	out["serverTime"] = stamp(c.now)
	out["deckName"] = reviewDeckName(c, sess)
	out["totalCards"] = len(ids)
	out["cards"] = cards
	out["canUndo"] = undoableReview(c, sess) != nil
	out["autoPlayAudio"] = flag(obj(sess["options"]), "autoPlayAudio")
	if str(sess, "status") == "completed" {
		out["sessionSummary"] = reviewSummary(c, sess)
	}
	return out, nil
}

func reviewContent(c *call, sess, card M, siblings int) (M, error) {
	note := c.s.get("note", str(card, "noteId"))
	nt := c.s.get("noteType", str(card, "noteTypeId"))
	d := c.s.get("deck", str(card, "deckId"))
	var template M
	for _, t := range rows(nt["templates"]) {
		if str(t, "templateId") == str(card, "templateId") {
			template = t
			break
		}
	}
	if template == nil {
		return nil, conflict("The card template no longer exists. Refresh the note.")
	}
	var state study.State
	if err := into(card["fsrs"], &state); err != nil {
		return nil, err
	}
	choices, err := study.Choices(state, studyPreset(c, d), localTime(c), str(card, "cardId"))
	if err != nil {
		return nil, err
	}
	previews := make(map[string]study.Interval, 4)
	requeueRatings := []string{}
	delays := M{}
	for _, grade := range []string{"again", "hard", "good", "easy"} {
		choice := choices[grade]
		previews[grade] = choice.Interval
		if choice.Next.Intraday() && inWindow(c, choice.Next.Due) {
			requeueRatings = append(requeueRatings, grade)
			delays[grade] = choice.Next.Due.Sub(c.now).Milliseconds()
		}
	}
	fields := obj(note["fields"])
	primary, secondary := primaryTexts(note, nt)
	if str(nt, "kind") == "photo_recall" {
		// A photo-only prompt is allowed to omit front. Do not promote its
		// answer into the question slot as a note-browser summary would.
		primary, secondary = str(fields, "front"), str(fields, "back")
	}
	media, urls, byID := []M{}, []string{}, M{}
	for _, f := range rows(nt["fields"]) {
		if !enum(str(f, "type"), "image", "audio") {
			continue
		}
		mid := str(fields, str(f, "fieldId"))
		m := c.s.get("media", mid)
		if m == nil || !flag(m, "complete") || byID[mid] != nil {
			continue
		}
		item := M{}
		for _, k := range []string{"mediaId", "kind", "publicUrl", "mimeType", "sizeBytes", "filename", "audioMeta", "cropMeta"} {
			item[k] = m[k]
		}
		if source := str(m, "source"); source != "" {
			item["source"] = source
		}
		media = append(media, item)
		urls = append(urls, str(m, "publicUrl"))
		byID[mid] = str(m, "publicUrl")
	}
	out := M{"cardId": card["cardId"], "noteId": card["noteId"], "deckId": card["deckId"], "cardKey": card["cardKey"],
		"cardEventId": str(card, "lastReviewEventId"), "requeueRatings": requeueRatings, "requeueDelayMs": delays,
		"ordinal": card["ordinal"], "siblingCount": siblings, "noteTypeKind": nt["kind"], "noteTypeName": nt["name"],
		"templateName": template["name"], "bookmarked": card["bookmarked"], "fields": fields, "template": template,
		"primaryText": primary, "secondaryText": secondary, "fieldDefinitions": nt["fields"], "mediaUrls": urls, "media": media, "mediaById": byID, "intervalPreviews": previews}
	if due := queueDue(c, sess, card); !due.IsZero() {
		out["learningDue"] = stamp(due)
	}
	_, suffix, _ := strings.Cut(str(card, "cardKey"), ":")
	index, _ := strconv.Atoi(suffix)
	switch str(nt, "kind") {
	case "cloze":
		payload := cp(obj(note["clozeConfig"]))
		payload["passage"] = primary
		for _, gap := range rows(payload["gaps"]) {
			if int(num(gap, "gapIndex")) == index {
				maps.Copy(payload, gap)
				break
			}
		}
		payload["gapIndex"] = index
		out["clozePayload"] = payload
	case "image_occlusion":
		payload := cp(obj(note["occlusionConfig"]))
		payload["labelIndex"] = index
		payload["imageUrl"] = byID[str(payload, "imageMediaId")]
		out["occlusionPayload"] = payload
	case "kanji_builder":
		out["kanjiPayload"] = note["kanjiConfig"]
	}
	return out, nil
}

func bookmarkCard(c *call) (any, error) {
	card := c.s.get("card", param(c.r, "cardId"))
	if !active(card) {
		return nil, missing("Card")
	}
	bookmarked, ok := c.in["bookmarked"].(bool)
	if !ok {
		return nil, bad("bookmarked must be a boolean.")
	}
	card["bookmarked"] = bookmarked
	card["updatedAt"] = stamp(c.now)
	return M{"bookmarked": bookmarked}, nil
}

var reviewUUID = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)

func submitReview(c *call) (any, error) {
	sessionID := param(c.r, "sessionId")
	sess := c.s.get("session", sessionID)
	if sess == nil {
		return nil, missing("Study session")
	}
	eventID := strings.ToLower(str(c.in, "reviewEventId"))
	cid, rating := str(c.in, "cardId"), str(c.in, "rating")
	duration, ok := c.in["durationMs"].(float64)
	if !reviewUUID.MatchString(eventID) || cid == "" || !enum(rating, "again", "hard", "good", "easy") || !ok || duration < 0 || duration > 600000 || duration != math.Trunc(duration) {
		return nil, bad("Supply a unique UUID, card, rating and duration in milliseconds (0–600000).")
	}
	// Check the idempotency key before checking the cursor. The cursor may
	// already be past this card (even completed) when a client retries.
	if saved := c.s.get("review", eventID); saved != nil {
		if str(saved, "sessionId") != sessionID || str(saved, "cardId") != cid || str(saved, "rating") != rating || num(saved, "durationMs") != duration {
			return nil, conflict("This review event ID already belongs to a different submission.")
		}
		return reviewResult(c, sess, saved, true)
	}
	ids := stringsOf(sess["cardIds"])
	i := int(num(sess, "currentIndex"))
	if str(sess, "status") != "active" || i >= len(ids) || ids[i] != cid {
		return nil, conflict("This card is not next in the active session. Resume to refresh.")
	}
	card := c.s.get("card", cid)
	if !eligibleForStudy(c, card, str(sess, "deckId")) {
		return nil, conflict("This card is no longer available. Resume to refresh.")
	}
	// IDs can legitimately repeat, even at the same index (one-card deck).
	// Modern clients supply the event token from the preloaded face. Check
	// after UUID deduplication so replay of an accepted write always succeeds.
	if token, present := c.in["expectedCardEventId"]; present {
		if value, ok := token.(string); !ok || value != str(card, "lastReviewEventId") {
			return nil, conflict("This card has already been rated. Resume to refresh.")
		}
	}
	again := stringsOf(sess["againCardIds"])
	retry := trackedStep(sess, cid) != ""
	if retry && !validStep(c, sess, card) {
		return nil, conflict("This retry was superseded. Resume to refresh.")
	}
	d := c.s.get("deck", str(card, "deckId"))
	var prev study.State
	if err := into(card["fsrs"], &prev); err != nil {
		return nil, err
	}
	if prev.LastReview != nil && c.now.Before(*prev.LastReview) {
		return nil, conflict("This card was just rated on another device. Resume to refresh.")
	}
	choices, err := study.Choices(prev, studyPreset(c, d), localTime(c), cid)
	if err != nil {
		return nil, err
	}
	next, interval := choices[rating].Next, choices[rating].Interval
	requeue := next.Intraday() && inWindow(c, next.Due)
	if expected, present := c.in["expectedRequeue"]; present && expected != requeue {
		return nil, conflict("The scheduling preset changed. Resume to refresh.")
	}
	note := c.s.get("note", str(card, "noteId"))
	label, _ := primaryTexts(note, c.s.get("noteType", str(card, "noteTypeId")))
	if runes := []rune(label); len(runes) > 120 {
		label = string(runes[:120])
	}
	log := M{"reviewEventId": eventID, "sessionId": sessionID, "cardId": cid, "noteId": card["noteId"], "deckId": card["deckId"],
		"rating": rating, "durationMs": duration, "cardLabel": label, "prevFsrs": card["fsrs"], "nextFsrs": asMap(next),
		"intervalDays": interval.Days, "intervalLabel": interval.Label, "undone": false, "reviewedAt": stamp(c.now),
		"requeued": requeue, "intraday": next.Intraday(), "wasRetry": retry, "firstAgain": rating == "again" && !slices.Contains(again, cid),
		"localDate": localTime(c).Format(time.DateOnly), "priorCardEvent": card["lastReviewEventId"]}
	if requeue {
		log["queueDue"] = stamp(placeRetry(c, sess, ids[i+1:], next.Due))
	}
	// The repository commits the guard, immutable event, card, cursor and
	// both daily counters together under the caller's partition revision.
	c.s.set("revevent", eventID, M{"reviewEventId": eventID})
	c.s.set("review", eventID, log)
	card["fsrs"] = log["nextFsrs"]
	card["lastReviewEventId"] = eventID
	card["updatedAt"] = stamp(c.now)
	// The session keeps one bounded ordering snapshot for Ctrl+Z, not one
	// whole queue in every review log. Incoming sessions from the previous
	// release stored just againCardIds, so upgrade pending tokens lazily.
	tokens := obj(sess["stepEvents"])
	if sess["stepEvents"] == nil {
		for _, id := range ids[i:] {
			if slices.Contains(again, id) {
				tokens[id] = str(c.s.get("card", id), "lastReviewEventId")
			}
		}
	}
	sess["undoQueue"] = M{"ids": slices.Clone(ids), "index": i}
	if next.Intraday() {
		tokens[cid] = eventID
	} else {
		delete(tokens, cid)
	}
	sess["stepEvents"] = tokens
	if !requeue {
		sess["currentIndex"] = i + 1
	}
	sess["lastReviewEventId"] = eventID
	sess["updatedAt"] = stamp(c.now)
	if flag(log, "firstAgain") {
		sess["againCardIds"] = append(again, cid)
	}
	adjustReviewCounts(c, sess, log, 1)
	ordered, cursor := liveQueue(c, sess)
	sess["cardIds"], sess["currentIndex"] = ordered, cursor
	if cursor == len(ordered) {
		completeReview(c, sess)
	}
	return reviewResult(c, sess, log, false)
}

func reviewSummary(c *call, sess M) M {
	total := num(sess, "reviewedCount")
	recalled := total - num(obj(sess["ratingCounts"]), "again")
	unique := total - num(sess, "inSessionRetries")
	return M{"deckName": reviewDeckName(c, sess), "totalCards": unique, "reviewedCount": total, "recalled": recalled,
		"studyTimeMs": sess["studyTimeMs"], "ratingCounts": sess["ratingCounts"], "againCardIds": sess["againCardIds"],
		"recallRatio": recalled / max(1, total)}
}

func reviewResult(c *call, sess, log M, duplicate bool) (M, error) {
	done := str(sess, "status") == "completed"
	out := M{"deduplicated": duplicate, "reviewedCount": sess["reviewedCount"], "currentIndex": sess["currentIndex"],
		"completed": done, "sessionSummary": nil, "requeueCard": nil, "serverTime": stamp(c.now), "orderedCardIds": stringsOf(sess["cardIds"])}
	if done {
		out["sessionSummary"] = reviewSummary(c, sess)
	} else if (flag(log, "requeued") || flag(log, "intraday")) && !flag(log, "undone") {
		// Also return the refreshed face for a lost-ACK retry, but do not
		// revive an older rotation if this card has since been graded again.
		card := c.s.get("card", str(log, "cardId"))
		if str(card, "lastReviewEventId") == str(log, "reviewEventId") &&
			eligibleForStudy(c, card, str(sess, "deckId")) && validStep(c, sess, card) {
			siblings := 0
			for _, other := range c.s.by["card"] {
				if active(other) && str(other, "noteId") == str(card, "noteId") {
					siblings++
				}
			}
			item, err := reviewContent(c, sess, card, siblings)
			if err != nil {
				return nil, err
			}
			out["requeueCard"] = item
		}
	}
	return out, nil
}

func adjustReviewCounts(c *call, sess, log M, delta float64) {
	ms := num(log, "durationMs") * delta
	rating := str(log, "rating")
	if flag(log, "wasRetry") {
		sess["inSessionRetries"] = num(sess, "inSessionRetries") + delta
	}
	sess["reviewedCount"] = num(sess, "reviewedCount") + delta
	sess["studyTimeMs"] = num(sess, "studyTimeMs") + ms
	counts := obj(sess["ratingCounts"])
	counts[rating] = num(counts, rating) + delta
	for _, did := range []string{str(log, "deckId"), "ALL"} {
		date := str(log, "localDate")
		key := date + "#" + did
		stats := c.s.get("daily", key)
		if stats == nil {
			stats = M{"localDate": date, "deckId": did, "reviews": 0, "introduced": 0, "recalled": 0, "againCount": 0, "studyTimeMs": 0}
			c.s.set("daily", key, stats)
		}
		if flag(log, "wasRetry") {
			stats["inSessionRetries"] = num(stats, "inSessionRetries") + delta
		}
		stats["reviews"] = num(stats, "reviews") + delta
		stats["studyTimeMs"] = num(stats, "studyTimeMs") + ms
		if str(obj(log["prevFsrs"]), "state") == "new" {
			stats["introduced"] = num(stats, "introduced") + delta
		}
		bucket := "recalled"
		if rating == "again" {
			bucket = "againCount"
		}
		stats[bucket] = num(stats, bucket) + delta
		stats["updatedAt"] = stamp(c.now)
	}
}

func undoableReview(c *call, sess M) M {
	ids := stringsOf(sess["cardIds"])
	eventID := str(sess, "lastReviewEventId")
	log := c.s.get("review", eventID)
	if str(sess, "status") != "active" || log == nil || flag(log, "undone") || str(log, "sessionId") != str(sess, "sessionId") || !slices.Contains(ids, str(log, "cardId")) {
		return nil
	}
	card := c.s.get("card", str(log, "cardId"))
	// Never erase a newer rating from another client or a changed schedule.
	if !eligibleForStudy(c, card, str(sess, "deckId")) || str(card, "lastReviewEventId") != eventID || !maps.Equal(obj(card["fsrs"]), obj(log["nextFsrs"])) {
		return nil
	}
	return log
}

func undoReview(c *call) (any, error) {
	sess := c.s.get("session", param(c.r, "sessionId"))
	if sess == nil {
		return nil, missing("Study session")
	}
	log := undoableReview(c, sess)
	if log == nil {
		return nil, conflict("No recent rating is available to undo in this session.")
	}
	cid := str(log, "cardId")
	card := c.s.get("card", cid)
	card["fsrs"] = log["prevFsrs"]
	card["lastReviewEventId"] = log["priorCardEvent"]
	card["updatedAt"] = stamp(c.now)
	log["undone"] = true
	sess["lastReviewEventId"] = nil
	sess["updatedAt"] = stamp(c.now)
	if old := obj(sess["undoQueue"]); len(old) > 0 {
		sess["cardIds"], sess["currentIndex"] = old["ids"], old["index"]
		delete(sess, "undoQueue")
		tokens := obj(sess["stepEvents"])
		if flag(log, "wasRetry") {
			tokens[cid] = log["priorCardEvent"]
		} else {
			delete(tokens, cid)
		}
		sess["stepEvents"] = tokens
	} else if flag(log, "requeued") {
		// Legacy sessions: undo the tail rotation, even for another Again on the sole card.
		ids := stringsOf(sess["cardIds"])
		idx := int(num(sess, "currentIndex"))
		copy(ids[idx+1:], ids[idx:len(ids)-1])
		ids[idx] = cid
		sess["cardIds"] = ids
	} else {
		sess["currentIndex"] = int(num(sess, "currentIndex")) - 1
	}
	if flag(log, "firstAgain") || (log["firstAgain"] == nil && str(log, "rating") == "again" && !flag(log, "wasRetry")) {
		sess["againCardIds"] = slices.DeleteFunc(stringsOf(sess["againCardIds"]), func(x string) bool { return x == cid })
	}
	adjustReviewCounts(c, sess, log, -1)
	ids, index := liveQueue(c, sess)
	if index >= len(ids) {
		return nil, errors.New("session cursor no longer matches its card")
	}
	// Reopen the previous prompt even if a different learner became due.
	if pos := slices.Index(ids[index:], cid); pos > 0 {
		copy(ids[index+1:index+pos+1], ids[index:index+pos])
		ids[index] = cid
	}
	sess["cardIds"], sess["currentIndex"] = ids, index
	return preloadedReview(c, sess)
}
