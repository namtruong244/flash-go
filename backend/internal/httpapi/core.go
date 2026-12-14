package httpapi

import (
	"slices"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/namtruong244/flash-go/backend/internal/crypto"
	"github.com/namtruong244/flash-go/backend/internal/study"
)

func profile(c *call) M {
	if p := c.s.get("profile", "me"); p != nil {
		return p
	}
	return M{"userId": c.identity.UserID, "email": c.identity.Email, "displayName": "", "avatarUrl": nil, "onboardingCompleted": false, "dailyGoalMinutes": 10, "reminderTime": "08:00", "reminderEnabled": true, "timezone": "UTC", "interfaceLanguage": "en", "autoPlayAudio": false, "showKeyboardHints": true, "aiProvider": "workers_ai", "geminiKeyConfigured": false, "geminiKeyHint": nil, "lastSyncedAt": stamp(c.now)}
}
func publicProfile(p M) M {
	out := cp(p)
	delete(out, "encryptedGeminiKey")
	delete(out, "avatarMediaId")
	return out
}
func localTime(c *call) time.Time {
	l, e := time.LoadLocation(str(profile(c), "timezone"))
	if e != nil {
		return c.now
	}
	return c.now.In(l)
}
func updateProfile(c *call, key []byte, setup bool) (any, error) {
	p := profile(c)
	for _, k := range []string{"displayName", "reminderTime", "timezone", "dailyGoalMinutes"} {
		if _, ok := c.in[k]; setup && !ok {
			return nil, bad(k + " is required.")
		}
	}
	if v, ok := c.in["displayName"]; ok {
		s, valid := v.(string)
		if !valid || !textLimit(s, 80) {
			return nil, bad("Display name must contain 1–80 characters.")
		}
		p["displayName"] = strings.TrimSpace(s)
	}
	if v, ok := c.in["reminderTime"]; ok {
		s, valid := v.(string)
		if _, e := time.Parse("15:04", s); !valid || e != nil || len(s) != 5 {
			return nil, bad("Reminder time must be HH:MM.")
		}
		p["reminderTime"] = s
	}
	if v, ok := c.in["timezone"]; ok {
		s, valid := v.(string)
		if _, e := time.LoadLocation(s); !valid || len(s) > 64 || s == "" || s == "Local" || e != nil {
			return nil, bad("Use a valid IANA time zone.")
		}
		p["timezone"] = s
	}
	if v, ok := c.in["dailyGoalMinutes"]; ok {
		n, valid := v.(float64)
		if !valid || n < 1 || n > 240 || n != float64(int(n)) {
			return nil, bad("Daily goal must be 1–240 minutes.")
		}
		p["dailyGoalMinutes"] = n
	}
	for _, k := range []string{"reminderEnabled", "autoPlayAudio", "showKeyboardHints"} {
		if v, ok := c.in[k]; ok {
			if b, valid := v.(bool); valid {
				p[k] = b
			} else {
				return nil, bad(k + " must be a boolean.")
			}
		}
	}
	if v, ok := c.in["aiProvider"]; ok {
		a, _ := v.(string)
		if !enum(a, "workers_ai", "gemini_byok") {
			return nil, bad("Unknown AI provider.")
		}
		p["aiProvider"] = a
	}
	if v, ok := c.in["geminiApiKey"]; ok {
		a, valid := v.(string)
		if v != nil && (!valid || len(a) > 512) {
			return nil, bad("Invalid Gemini API key.")
		}
		if a == "" {
			delete(p, "encryptedGeminiKey")
			p["geminiKeyConfigured"] = false
			p["geminiKeyHint"] = nil
		} else {
			if len(key) != 32 {
				return nil, unavailable("Encrypted API key storage is not configured.")
			}
			enc, e := crypto.Encrypt(key, c.identity.UserID, strings.TrimSpace(a))
			if e != nil {
				return nil, e
			}
			p["encryptedGeminiKey"] = enc
			p["geminiKeyConfigured"] = true
			p["geminiKeyHint"] = crypto.Hint(a)
		}
	}
	if v, ok := c.in["avatarMediaId"]; ok {
		a, _ := v.(string)
		if a == "" {
			delete(p, "avatarMediaId")
			p["avatarUrl"] = nil
		} else {
			m := c.s.get("media", a)
			if m == nil || !flag(m, "complete") || str(m, "kind") != "image" {
				return nil, bad("Avatar image does not exist.")
			}
			p["avatarMediaId"] = a
			p["avatarUrl"] = m["publicUrl"]
		}
	}
	p["lastSyncedAt"] = stamp(c.now)
	c.s.set("profile", "me", p)
	return publicProfile(p), nil
}
func registerDevice(c *call) (any, error) {
	client := str(c.in, "clientType")
	if !enum(client, "web", "ios", "android") {
		return nil, bad("Unknown device type.")
	}
	ua := c.r.UserAgent()
	if len(ua) > 512 {
		ua = ua[:512]
	}
	if c.identity.TokenFamily != "" {
		for _, d := range c.s.all("device") {
			if str(d, "tokenFamily") == c.identity.TokenFamily {
				if flag(d, "revoked") {
					return nil, problem{"device_session_invalid", 401, "This device session was revoked. Sign in again."}
				}
				if when(d, "expiresAt").After(c.now) {
					return M{"deviceSessionId": d["deviceSessionId"]}, nil
				}
			}
		}
	}
	k := id()
	exp := c.now.AddDate(0, 0, 30)
	c.s.set("device", k, M{"deviceSessionId": k, "clientType": client, "userAgent": ua, "tokenFamily": c.identity.TokenFamily, "lastSeenAt": stamp(c.now), "expiresAt": stamp(exp), "ttl": exp.Unix(), "revoked": false})
	return M{"deviceSessionId": k}, nil
}
func revokeOthers(c *call) (any, error) {
	except := c.r.Header.Get("X-Device-Session-Id")
	if except == "" || c.s.get("device", except) == nil {
		return nil, bad("Register this device session first.")
	}
	n := 0
	for _, d := range c.s.all("device") {
		if str(d, "deviceSessionId") != except && !flag(d, "revoked") {
			d["revoked"] = true
			n++
		}
	}
	return M{"revokedCount": n}, nil
}
func seed(c *call) {
	for _, kind := range []string{"basic", "basic_reversed", "basic_optional_reversed", "type_answer", "cloze", "image_occlusion", "kanji_builder", "photo_recall"} {
		if c.s.get("noteType", kind) != nil {
			continue
		}
		label, fields, tpls := builtin(kind)
		c.s.set("noteType", kind, M{"noteTypeId": kind, "kind": kind, "name": label, "isBuiltIn": true, "fields": fields, "templates": tpls})
	}
	if c.s.get("preset", "everyday") == nil {
		p := asMap(study.DefaultPreset())
		p["presetId"] = "everyday"
		p["name"] = "Everyday"
		p["isDefault"] = true
		c.s.set("preset", "everyday", p)
	}
}
func active(d M) bool { return d != nil && str(d, "status") == "active" }
func deckResponse(c *call, d M) M {
	if d == nil {
		return nil
	}
	id := str(d, "deckId")
	o := cp(d)
	notes, cards, ready, fresh := 0, 0, 0, 0
	if a := c.s.get("media", str(d, "coverMediaId")); a != nil && flag(a, "complete") {
		o["coverUrl"] = a["publicUrl"]
	}
	if _, ok := o["coverUrl"]; !ok {
		o["coverUrl"] = nil
	}
	end := localTime(c)
	y, m, day := end.Date()
	end = time.Date(y, m, day+1, 0, 0, 0, 0, end.Location())
	var nextDue time.Time
	for _, n := range c.s.all("note") {
		if str(n, "deckId") == id && str(n, "status") != "trashed" {
			notes++
		}
	}
	for _, card := range c.s.all("card") {
		if str(card, "deckId") != id || str(card, "status") != "active" {
			continue
		}
		cards++
		if flag(card, "suspended") || !active(d) {
			continue
		}
		fs := obj(card["fsrs"])
		if str(fs, "state") == "new" {
			fresh++
			continue
		}
		due := when(fs, "due")
		if !due.IsZero() && due.Before(end) {
			ready++
		}
		if !due.IsZero() && (nextDue.IsZero() || due.Before(nextDue)) {
			nextDue = due
		}
	}
	ready, fresh = studyCounts(c, d)
	o["noteCount"] = notes
	o["cardCount"] = cards
	o["dueTodayCount"] = ready
	o["newTodayCount"] = fresh
	o["estimatedMinutes"] = (ready + fresh + 5) / 6
	switch {
	case ready+fresh > 0:
		o["nextDueLabel"] = "Today"
	case !nextDue.IsZero():
		o["nextDueLabel"] = nextDue.In(end.Location()).Format("Jan 2")
	default:
		o["nextDueLabel"] = "No upcoming cards"
	}
	return o
}
func newDeck(c *call, in M) (M, error) {
	seed(c)
	name := strings.TrimSpace(str(in, "name"))
	if !textLimit(name, 100) {
		return nil, bad("Deck name must contain 1–100 characters.")
	}
	nt, pr := str(in, "defaultNoteTypeId"), str(in, "fsrsPresetId")
	if nt == "" {
		nt = "basic"
	}
	if pr == "" {
		pr = "everyday"
	}
	if c.s.get("noteType", nt) == nil || c.s.get("preset", pr) == nil {
		return nil, bad("Note type or study preset does not exist.")
	}
	did := id()
	d := M{"deckId": did, "name": name, "defaultNoteTypeId": nt, "fsrsPresetId": pr, "status": "active", "coverUrl": nil, "archivedAt": nil, "createdAt": stamp(c.now), "updatedAt": stamp(c.now)}
	c.s.set("deck", did, d)
	return d, nil
}

var starters = map[string][][]string{
	"starter_english":  {{"figure out", "to understand or solve something"}, {"come across", "to find something by chance"}, {"keep up", "to stay at the same pace"}, {"make a point", "to make an effort to do something"}, {"take a break", "to stop and rest briefly"}, {"pick up", "to acquire a skill informally"}, {"look forward to", "to feel pleased about a future event"}, {"carry on", "to continue"}},
	"starter_japanese": {{"こんにちは", "Hello"}, {"ありがとう", "Thank you"}, {"水（みず）", "Water"}, {"本（ほん）", "Book"}, {"駅（えき）", "Station"}, {"今日（きょう）", "Today"}, {"友達（ともだち）", "Friend"}, {"お願いします", "Please"}},
}

func firstDeck(c *call) (any, error) {
	p := profile(c)
	if str(p, "displayName") == "" {
		return nil, conflict("Make a study plan first.")
	}
	if flag(p, "onboardingCompleted") {
		d := c.s.get("deck", str(p, "firstDeckId"))
		if d != nil {
			return deckResponse(c, d), nil
		}
		return nil, conflict("Onboarding is already completed.")
	}
	a := str(c.in, "action")
	name := str(c.in, "deckName")
	switch a {
	case "starter_english":
		name = "English in Motion"
	case "starter_japanese":
		name = "Everyday Japanese"
	case "empty_deck", "import_redirect":
		if name == "" {
			name = "My first deck"
		}
	default:
		return nil, bad("Choose a first-deck action.")
	}
	d, e := newDeck(c, M{"name": name})
	if e != nil {
		return nil, e
	}
	did := str(d, "deckId")
	for _, card := range starters[a] {
		if _, e = putNote(c, id(), M{"deckId": did, "noteTypeId": "basic", "fields": M{"front": card[0], "back": card[1]}}); e != nil {
			return nil, e
		}
	}
	if e := starterSamples(c, did, a); e != nil {
		return nil, e
	}
	p["onboardingCompleted"] = true
	p["firstDeckId"] = did
	p["lastSyncedAt"] = stamp(c.now)
	c.s.set("profile", "me", p)
	return deckResponse(c, d), nil
}
func deckList(c *call) (any, error) {
	match := c.r.URL.Query().Get("status")
	if match == "" {
		match = "active"
	}
	if !enum(match, "active", "archived") {
		return nil, bad("Unknown deck status.")
	}
	out := []M{}
	n := 0
	for _, d := range c.s.all("deck") {
		if str(d, "status") == match {
			v := deckResponse(c, d)
			out = append(out, v)
			n += int(num(v, "cardCount"))
		}
	}
	slices.SortStableFunc(out, func(a, b M) int {
		return strings.Compare(strings.ToLower(str(a, "name")), strings.ToLower(str(b, "name")))
	})
	return M{"decks": out, "totalDecks": len(out), "totalCards": n}, nil
}
func deckByRoute(c *call) M { return c.s.get("deck", param(c.r, "deckId")) }
func editDeck(c *call) (any, error) {
	d := deckByRoute(c)
	if d == nil || str(d, "status") == "trashed" {
		return nil, missing("Deck")
	}
	if v, ok := c.in["name"]; ok {
		n, _ := v.(string)
		if !textLimit(n, 100) {
			return nil, bad("Invalid deck name.")
		}
		d["name"] = strings.TrimSpace(n)
	}
	for _, x := range [][2]string{{"defaultNoteTypeId", "noteType"}, {"fsrsPresetId", "preset"}, {"coverMediaId", "media"}} {
		if v, ok := c.in[x[0]]; ok {
			if v == nil && x[1] == "media" {
				delete(d, x[0])
				continue
			}
			k, _ := v.(string)
			m := c.s.get(x[1], k)
			if m == nil || (x[1] == "media" && (!flag(m, "complete") || str(m, "kind") != "image")) {
				return nil, bad(x[0] + " does not exist.")
			}
			d[x[0]] = k
		}
	}
	d["updatedAt"] = stamp(c.now)
	return deckResponse(c, d), nil
}
func transition(c *call, d M, status string) (any, error) {
	if d == nil {
		return nil, missing("Deck")
	}
	old := str(d, "status")
	if old == "trashed" || old == status {
		return nil, conflict("That deck is already " + old + ".")
	}
	d["status"] = status
	markDeckCards(c, str(d, "deckId"), status == "active")
	d["updatedAt"] = stamp(c.now)
	if status == "archived" {
		d["archivedAt"] = stamp(c.now)
	} else if status == "active" {
		d["archivedAt"] = nil
	} else {
		trashItem(c, d, old)
	}
	return M{}, nil
}
func trashItem(c *call, m M, old string) {
	m["previousStatus"] = old
	m["status"] = "trashed"
	m["deletedAt"] = stamp(c.now)
	m["purgeAt"] = stamp(c.now.AddDate(0, 0, 30))
	m["ttl"] = c.now.AddDate(0, 0, 32).Unix()
}
func detailDeck(c *call) (any, error) {
	d := deckByRoute(c)
	if d == nil || str(d, "status") == "trashed" {
		return nil, missing("Deck")
	}
	res := deckResponse(c, d)
	did := str(d, "deckId")
	recent := []M{}
	for _, n := range c.s.all("note") {
		if str(n, "deckId") == did && str(n, "status") != "trashed" {
			recent = append(recent, n)
		}
	}
	slices.SortStableFunc(recent, func(a, b M) int {
		return when(b, "updatedAt").Compare(when(a, "updatedAt"))
	})
	summaries := make([]M, 0, min(len(recent), 3))
	for _, n := range recent[:min(len(recent), 3)] {
		summary := noteSummary(c, n)
		if url := noteImageURL(c, n); url != "" {
			summary["thumbnailUrl"] = url
		}
		summaries = append(summaries, summary)
	}
	res["recentlyEdited"] = summaries
	res["next7Days"] = scheduleBars(c, did, 7)
	return res, nil
}
func (s *Server) coreRoutes(r chi.Router) {
	r.Get("/me", s.handle(200, func(c *call) (any, error) { return publicProfile(profile(c)), nil }))
	r.Patch("/me", s.handle(200, func(c *call) (any, error) { return updateProfile(c, s.key, false) }))
	r.Post("/onboarding/study-plan", s.handle(200, func(c *call) (any, error) { return updateProfile(c, s.key, true) }))
	r.Post("/onboarding/first-deck", s.handle(201, firstDeck))
	r.Post("/auth/sessions/register", s.handle(200, registerDevice))
	r.Post("/auth/sessions/revoke-others", s.handle(200, revokeOthers))
	r.Get("/decks", s.handle(200, deckList))
	r.Post("/decks", s.handle(201, func(c *call) (any, error) {
		d, e := newDeck(c, c.in)
		if e != nil {
			return nil, e
		}
		return deckResponse(c, d), nil
	}))
	r.Get("/decks/{deckId}", s.handle(200, detailDeck))
	r.Patch("/decks/{deckId}", s.handle(200, editDeck))
	r.Delete("/decks/{deckId}", s.handle(200, func(c *call) (any, error) { return transition(c, deckByRoute(c), "trashed") }))
	r.Post("/decks/{deckId}/archive", s.handle(200, func(c *call) (any, error) { return transition(c, deckByRoute(c), "archived") }))
	r.Post("/decks/{deckId}/restore", s.handle(200, func(c *call) (any, error) { return transition(c, deckByRoute(c), "active") }))
	s.otpRoutes(r)
}
func (s *Server) otpRoutes(r chi.Router) {
	r.Post("/auth/email-otp/request", s.verifier.EmailOTP)
	r.Post("/auth/email-otp/verify", s.verifier.EmailOTP)
}
