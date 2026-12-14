package httpapi

import (
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/namtruong244/flash-go/backend/internal/cardgen"
	"github.com/namtruong244/flash-go/backend/internal/template"
)

func shortRunes(s string, n int) string { r := []rune(s); return string(r[:min(len(r), n)]) }
func validTag(s string) bool {
	if !textLimit(s, 40) {
		return false
	}
	for _, r := range s {
		if !(unicode.IsLetter(r) || r >= '0' && r <= '9' || r == '_' || r == '-') {
			return false
		}
	}
	return true
}
func field(k, name, typ string, required bool, order int) M {
	return M{"fieldId": k, "name": name, "type": typ, "required": required, "hideWhenEmpty": !required, "order": order, "notesWithData": 0}
}
func block(fieldID string) M {
	return M{"blockId": fieldID, "fieldId": fieldID, "kind": "field", "emphasis": "normal", "alignment": "left"}
}
func tpl(k, name string, front, back []M) M {
	return M{"templateId": k, "name": name, "frontBlocks": front, "backBlocks": back, "useCustomHtml": false, "frontHtml": nil, "backHtml": nil, "css": nil, "typeAnswerFieldId": nil}
}
func builtin(kind string) (string, []M, []M) {
	f := []M{field("front", "Front", "text", true, 0), field("back", "Back", "text", true, 1), field("image", "Image", "image", false, 2), field("audio", "Audio", "audio", false, 3)}
	t := tpl("forward", "Forward", []M{block("front"), block("image")}, []M{block("back"), block("audio")})
	name := "Basic"
	switch kind {
	case "basic_reversed":
		name = "Basic (and reversed)"
		return name, f, []M{t, tpl("reverse", "Reverse", []M{block("back")}, []M{block("front")})}
	case "basic_optional_reversed":
		name = "Basic (optional reversed)"
		f = append(f, field("reverse", "Add Reverse", "text", false, 4))
		rt := tpl("reverse", "Reverse", []M{block("back")}, []M{block("front")})
		rt["optionalReverseFlagFieldId"] = "reverse"
		return name, f, []M{t, rt}
	case "type_answer":
		name = "Type Answer"
		t["typeAnswerFieldId"] = "back"
		f = append(f, field("hint", "Hint", "text", false, 4), field("example", "Example", "text", false, 5))
	case "cloze":
		name = "Cloze + Multiple Choice"
		f[0]["name"] = "Text"
		f[1]["required"] = false
	case "image_occlusion":
		name = "Image Occlusion"
		f[0]["required"] = false
		f[1]["required"] = false
		f[2]["required"] = true
	case "kanji_builder":
		name = "Kanji Builder"
		f[0]["name"] = "Word"
		f[1]["name"] = "Meaning"
		f = append(f, field("reading", "Reading", "text", false, 4))
	case "photo_recall":
		name = "Photo Recall"
		f[0]["required"] = false
		f[2]["required"] = true
	}
	return name, f, []M{t}
}
func searchable(fields M, tags []string) string {
	keys := []string{}
	for k := range fields {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	words := []string{}
	for _, k := range keys {
		switch v := fields[k].(type) {
		case string:
			words = append(words, v)
		case float64:
			words = append(words, fmt.Sprint(v))
		case []any:
			words = append(words, stringsOf(v)...)
		}
	}
	return shortRunes(cardgen.NormalizeSearch(append(words, tags...)...), 2000)
}
func primaryTexts(n M, nt M) (string, string) {
	fs := obj(n["fields"])
	out := []string{}
	for _, f := range rows(nt["fields"]) {
		if enum(str(f, "type"), "text", "rich_text", "number", "list") {
			v := fs[str(f, "fieldId")]
			if s, ok := v.(string); ok {
				out = append(out, s)
			} else if v != nil {
				out = append(out, fmt.Sprint(v))
			}
		}
		if len(out) == 2 {
			break
		}
	}
	for len(out) < 2 {
		out = append(out, "")
	}
	return out[0], out[1]
}

// Resolve the first finished image from a typed field of the current note.
func noteImageURL(c *call, n M) string {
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

func noteSummary(c *call, n M) M {
	nt := c.s.get("noteType", str(n, "noteTypeId"))
	a, b := primaryTexts(n, nt)
	count := 0
	var next time.Time
	newCard := false
	for _, k := range c.s.all("card") {
		if str(k, "noteId") != str(n, "noteId") || str(k, "status") != "active" {
			continue
		}
		count++
		fs := obj(k["fsrs"])
		if str(fs, "state") == "new" {
			newCard = true
			continue
		}
		d := when(fs, "due")
		if !d.IsZero() && (next.IsZero() || d.Before(next)) {
			next = d
		}
	}
	label := "—"
	if newCard {
		label = "New"
	} else if !next.IsZero() {
		label = next.In(localTime(c).Location()).Format("Jan 2")
	}
	var nextAt any
	if !next.IsZero() {
		nextAt = stamp(next)
	}
	return M{"noteId": n["noteId"], "deckId": n["deckId"], "noteTypeId": n["noteTypeId"], "noteTypeName": str(nt, "name"), "primaryText": a, "secondaryText": b, "cardCount": count, "nextReviewLabel": label, "nextReviewAt": nextAt, "tags": stringsOf(n["tags"]), "suspended": flag(n, "suspended"), "updatedAt": n["updatedAt"]}
}
func noteOut(c *call, n M) M {
	p := cp(n)
	cards := []M{}
	for _, k := range c.s.all("card") {
		if str(k, "noteId") == str(n, "noteId") && str(k, "status") == "active" {
			cards = append(cards, k)
		}
	}
	slices.SortStableFunc(cards, func(a, b M) int { return int(num(a, "ordinal") - num(b, "ordinal")) })
	p["cards"] = cards
	mediaRefs := []M{}
	seen := map[string]bool{}
	for _, val := range obj(n["fields"]) {
		if k, ok := val.(string); ok {
			m := c.s.get("media", k)
			if m != nil && flag(m, "complete") && !seen[k] {
				mediaRefs = append(mediaRefs, visibleMedia(m))
				seen[k] = true
			}
		}
	}
	if k := str(obj(n["occlusionConfig"]), "imageMediaId"); k != "" && !seen[k] {
		if m := c.s.get("media", k); m != nil && flag(m, "complete") {
			mediaRefs = append(mediaRefs, visibleMedia(m))
		}
	}
	p["media"] = mediaRefs
	return p
}
func validateFields(c *call, nt M, fields M) error {
	known := map[string]bool{}
	for _, f := range rows(nt["fields"]) {
		k := str(f, "fieldId")
		known[k] = true
		v := fields[k]
		present := v != nil && v != ""
		if present {
			if s, ok := v.(string); ok {
				present = strings.TrimSpace(s) != ""
			}
			if a, ok := v.([]any); ok {
				present = len(a) > 0
			}
		}
		if !present {
			if flag(f, "required") {
				return bad(str(f, "name") + " is required.")
			}
			continue
		}
		valid := false
		switch str(f, "type") {
		case "text", "rich_text":
			s, ok := v.(string)
			valid = ok && utf8.RuneCountInString(s) <= 4000
		case "number":
			_, valid = v.(float64)
		case "list":
			a, ok := v.([]any)
			valid = ok && len(a) <= 50
			for _, x := range a {
				if s, ok := x.(string); !ok || len(s) > 512 {
					valid = false
				}
			}
		case "image", "audio":
			s, ok := v.(string)
			m := c.s.get("media", s)
			valid = ok && m != nil && str(m, "kind") == str(f, "type") && flag(m, "complete")
		}
		if !valid {
			return bad("Invalid " + str(f, "name") + " value.")
		}
	}
	for k := range fields {
		if !known[k] {
			return bad("Unknown field identifier: " + k)
		}
	}
	return nil
}
func putNote(c *call, nid string, in M) (M, error) {
	did, ntid := str(in, "deckId"), str(in, "noteTypeId")
	d, nt := c.s.get("deck", did), c.s.get("noteType", ntid)
	if !active(d) || nt == nil {
		return nil, bad("Select an active deck and a valid note type.")
	}
	f, valid := in["fields"].(M)
	if !valid || f == nil {
		return nil, bad("Note fields are required.")
	}
	if e := validateFields(c, nt, f); e != nil {
		return nil, e
	}
	tags := stringsOf(in["tags"])
	if len(tags) > 20 {
		return nil, bad("Too many tags.")
	}
	cleanTags := []string{}
	for _, tag := range tags {
		t := strings.TrimSpace(tag)
		if !validTag(t) {
			return nil, bad("Tags must contain 1–40 characters.")
		}
		if !slices.Contains(cleanTags, t) {
			cleanTags = append(cleanTags, t)
		}
	}
	old := c.s.get("note", nid)
	if str(old, "status") == "trashed" {
		return nil, conflict("Restore the note before editing.")
	}
	previous := []M{}
	for _, card := range c.s.all("card") {
		if str(card, "noteId") == nid {
			previous = append(previous, card)
		}
	}
	if str(nt, "kind") == "image_occlusion" {
		mid := str(obj(in["occlusionConfig"]), "imageMediaId")
		m := c.s.get("media", mid)
		if m == nil || !flag(m, "complete") || str(m, "kind") != "image" || str(f, "image") != mid {
			return nil, bad("Select the same uploaded image for all occlusion pins.")
		}
	}
	specs, e := cardgen.Generate(str(nt, "kind"), nt["templates"], f, in["clozeConfig"], in["occlusionConfig"], in["kanjiConfig"])
	if e != nil {
		return nil, bad(e.Error())
	}
	cards, removed, e := cardgen.Reconcile(previous, specs, id, c.now)
	if e != nil {
		return nil, e
	}
	for _, card := range cards {
		card["noteId"] = nid
		card["deckId"] = did
		card["queueDisabled"] = !active(c.s.get("deck", did))
		card["noteTypeId"] = ntid
		card["suspended"] = flag(old, "suspended")
		if str(card, "status") == "" {
			card["status"] = "active"
		}
		c.s.set("card", str(card, "cardId"), card)
	}
	for _, card := range removed {
		card["status"] = "retired"
		c.s.set("card", str(card, "cardId"), card)
	}
	created := str(old, "createdAt")
	if created == "" {
		created = stamp(c.now)
	}
	n := M{"noteId": nid, "deckId": did, "noteTypeId": ntid, "fields": f, "tags": cleanTags, "clozeConfig": in["clozeConfig"], "occlusionConfig": in["occlusionConfig"], "kanjiConfig": in["kanjiConfig"], "suspended": flag(old, "suspended"), "status": "active", "createdAt": created, "updatedAt": stamp(c.now)}
	a, b := primaryTexts(n, nt)
	n["primaryText"] = shortRunes(a, 200)
	n["secondaryText"] = shortRunes(b, 400)
	n["searchText"] = searchable(f, cleanTags)
	c.s.set("note", nid, n)
	return noteOut(c, n), nil
}
func reachableNote(c *call, n M) bool {
	if n == nil || str(n, "status") == "trashed" {
		return false
	}
	d := c.s.get("deck", str(n, "deckId"))
	return d != nil && str(d, "status") != "trashed"
}
func findNote(c *call) M {
	n := c.s.get("note", param(c.r, "noteId"))
	if !reachableNote(c, n) {
		return nil
	}
	return n
}

func listNotes(c *call) (any, error) {
	q := c.r.URL.Query()
	nought := []M{}
	for _, n := range c.s.all("note") {
		d := c.s.get("deck", str(n, "deckId"))
		if str(n, "status") == "trashed" || d == nil || str(d, "status") == "trashed" {
			continue
		}
		if v := q.Get("deckId"); v != "" && str(n, "deckId") != v {
			continue
		}
		if v := q.Get("noteTypeId"); v != "" && str(n, "noteTypeId") != v {
			continue
		}
		if v := q.Get("tag"); v != "" && !slices.Contains(stringsOf(n["tags"]), v) {
			continue
		}
		match := true
		for _, term := range strings.Fields(cardgen.NormalizeSearch(q.Get("q"))) {
			if !strings.Contains(str(n, "searchText"), term) {
				match = false
				break
			}
		}
		if !match {
			continue
		}
		nought = append(nought, noteSummary(c, n))
	}
	key := "updatedAt"
	ascending := false
	switch q.Get("sort") {
	case "word_asc":
		key = "primaryText"
		ascending = true
	case "next_review":
		key = "nextReviewAt"
		ascending = true
	case "last_edited", "":
	default:
		return nil, bad("Unknown note order.")
	}
	slices.SortStableFunc(nought, func(a, b M) int {
		x, y := strings.ToLower(str(a, key)), strings.ToLower(str(b, key))
		if x == "" && y != "" {
			return 1
		}
		if y == "" && x != "" {
			return -1
		}
		if ascending {
			return strings.Compare(x, y)
		}
		return strings.Compare(y, x)
	})
	p, next, e := page(nought, "noteId", q.Get("cursor"), limit(c.r, 20, 100))
	if e != nil {
		return nil, e
	}
	// Resolve media only for the rows sent to the client.
	for _, summary := range p {
		if url := noteImageURL(c, c.s.get("note", str(summary, "noteId"))); url != "" {
			summary["thumbnailUrl"] = url
		}
	}
	return M{"notes": p, "totalMatching": len(nought), "nextCursor": next}, nil
}
func changeCards(c *call, n M) int {
	count := 0
	for _, card := range c.s.all("card") {
		if str(card, "noteId") == str(n, "noteId") && str(card, "status") != "retired" {
			count++
			card["deckId"] = n["deckId"]
			card["queueDisabled"] = !active(c.s.get("deck", str(n, "deckId")))
			card["suspended"] = flag(n, "suspended")
			if str(n, "status") == "trashed" {
				card["status"] = "trashed"
			} else {
				card["status"] = "active"
			}
		}
	}
	return count
}
func bulk(c *call) (any, error) {
	ids := stringsOf(c.in["noteIds"])
	if len(ids) < 1 || len(ids) > 200 {
		return nil, bad("Select 1–200 notes.")
	}
	move := str(c.in, "moveToDeckId")
	if move != "" && !active(c.s.get("deck", move)) {
		return nil, bad("The target deck is not active.")
	}
	tags := stringsOf(c.in["addTags"])
	for _, t := range tags {
		if !validTag(t) {
			return nil, bad("Tags must contain 1–40 characters.")
		}
	}
	ncount, ccount := 0, 0
	seen := map[string]bool{}
	for _, key := range ids {
		if seen[key] {
			continue
		}
		seen[key] = true
		n := c.s.get("note", key)
		if !reachableNote(c, n) {
			return nil, missing("Note")
		}
		if v, ok := c.in["suspend"].(bool); ok {
			n["suspended"] = v
		}
		if move != "" {
			n["deckId"] = move
		}
		ns := stringsOf(n["tags"])
		for _, t := range tags {
			if !slices.Contains(ns, t) {
				ns = append(ns, t)
			}
		}
		if len(ns) > 20 {
			return nil, bad("Too many tags.")
		}
		n["tags"] = ns
		n["searchText"] = searchable(obj(n["fields"]), ns)
		n["updatedAt"] = stamp(c.now)
		if flag(c.in, "deleteToTrash") {
			trashItem(c, n, "active")
		}
		ccount += changeCards(c, n)
		ncount++
	}
	return M{"affectedNotes": ncount, "affectedCards": ccount}, nil
}
func noteType(c *call) M { seed(c); return c.s.get("noteType", param(c.r, "noteTypeId")) }
func createType(c *call) (any, error) {
	seed(c)
	name := strings.TrimSpace(str(c.in, "name"))
	if !textLimit(name, 80) {
		return nil, bad("Enter a note type name.")
	}
	k := id()
	_, f, t := builtin("basic")

	if src := str(c.in, "cloneFromNoteTypeId"); src != "" {
		old := c.s.get("noteType", src)
		if old == nil {
			return nil, missing("Note type")
		}
		f, t = rows(old["fields"]), rows(old["templates"])
	}
	if flag(c.in, "createReverseCard") {
		if len(t) < 1 || len(t) >= 10 {
			return nil, bad("Cannot add a reverse template to this note type.")
		}
		front, back := rows(t[0]["backBlocks"]), rows(t[0]["frontBlocks"])
		t = append(t, tpl(id(), "Reverse", front, back))
	}

	nt := M{"noteTypeId": k, "name": name, "kind": "custom", "isBuiltIn": false, "fields": f, "templates": t}
	c.s.set("noteType", k, nt)
	return nt, nil
}
func withFieldUsage(c *call, nt M) M {
	m := cp(nt)
	fs := []M{}
	for _, f := range rows(nt["fields"]) {
		x := cp(f)
		n := 0
		for _, note := range c.s.all("note") {
			if str(note, "status") != "trashed" && str(note, "noteTypeId") == str(nt, "noteTypeId") {
				if v := obj(note["fields"])[str(f, "fieldId")]; v != nil && v != "" {
					n++
				}
			}
		}
		x["notesWithData"] = n
		fs = append(fs, x)
	}
	m["fields"] = fs
	return m
}
func addField(c *call) (any, error) {
	nt := noteType(c)
	if nt == nil {
		return nil, missing("Note type")
	}
	fs := rows(nt["fields"])
	if len(fs) >= 25 {
		return nil, bad("A note type supports up to 25 fields.")
	}
	name := strings.TrimSpace(str(c.in, "name"))
	typ, side := str(c.in, "type"), str(c.in, "showOnSide")
	if (!textLimit(name, 60) || strings.ContainsAny(name, "{}")) || !enum(typ, "text", "rich_text", "image", "audio", "number", "list") || !enum(side, "none", "front", "back") {
		return nil, bad("Invalid field definition.")
	}
	for _, v := range fs {
		if strings.EqualFold(name, str(v, "name")) {
			return nil, conflict("That field name is already used.")
		}
	}
	k := id()
	f := field(k, name, typ, flag(c.in, "required"), len(fs))
	if v, ok := c.in["hideWhenEmpty"].(bool); ok {
		f["hideWhenEmpty"] = v
	}
	nt["fields"] = append(fs, f)
	if side != "none" {
		tid := str(c.in, "showOnTemplateId")
		found := false
		for _, v := range rows(nt["templates"]) {
			if tid == "" || tid == str(v, "templateId") {
				key := side + "Blocks"
				bs := rows(v[key])
				if len(bs) >= 25 {
					return nil, bad("A side supports up to 25 blocks.")
				}
				v[key] = append(bs, block(k))
				found = true
				break
			}
		}
		if !found {
			return nil, missing("Template")
		}
	}
	if key := str(c.in, "currentNoteId"); key != "" {
		n := c.s.get("note", key)
		if n == nil || str(n, "noteTypeId") != str(nt, "noteTypeId") || str(n, "status") == "trashed" {
			return nil, missing("Note")
		}
		f := obj(n["fields"])
		f[k] = c.in["currentNoteValue"]
		if e := validateFields(c, nt, f); e != nil {
			return nil, e
		}
		n["updatedAt"] = stamp(c.now)
	}
	return withFieldUsage(c, nt), nil
}
func reorderFields(c *call) (any, error) {
	nt := noteType(c)
	if nt == nil {
		return nil, missing("Note type")
	}
	original := rows(nt["fields"])
	inputs := rows(c.in["fields"])
	if len(original) != len(inputs) {
		return nil, bad("Send all fields once.")
	}
	byID := map[string]M{}
	for _, x := range original {
		byID[str(x, "fieldId")] = x
	}
	out := []M{}
	requireEmpty := map[string]bool{}
	for _, input := range inputs {
		k := str(input, "fieldId")
		f := byID[k]
		if f == nil {
			return nil, bad("Field IDs must be unique and already exist.")
		}
		delete(byID, k)
		// Keep IDs, ownership and usage counts server-managed. Older clients
		// that submit just IDs for sorting must retain their field settings.
		f = cp(f)
		if _, ok := input["name"]; ok {
			name := strings.TrimSpace(str(input, "name"))
			if !textLimit(name, 60) || strings.ContainsAny(name, "{}") {
				return nil, bad("Enter a valid field name.")
			}
			f["name"] = name
		}
		for _, existing := range out {
			if strings.EqualFold(str(existing, "name"), str(f, "name")) {
				return nil, conflict("That field name is already used.")
			}
		}
		if _, ok := input["type"]; ok {
			kind := str(input, "type")
			if !enum(kind, "text", "rich_text", "image", "audio", "number", "list") {
				return nil, bad("Invalid field type.")
			}
			if kind != str(f, "type") && enum(k, "front", "back", "image", "audio", "reverse", "reading", "hint", "example") {
				return nil, conflict("Choose a new field instead of changing a built-in field type.")
			}
			// Media IDs are also encoded as strings. Merely checking the
			// JSON type would let an image become its internal ID as text.
			old := str(f, "type")
			if old != kind && !(enum(old, "text", "rich_text") && enum(kind, "text", "rich_text")) {
				requireEmpty[k] = true
			}
			f["type"] = kind
		}
		for _, prop := range []string{"required", "hideWhenEmpty"} {
			if value, ok := input[prop]; ok {
				if _, valid := value.(bool); !valid {
					return nil, bad("Invalid field option.")
				}
				f[prop] = value
			}
		}
		f["order"] = len(out)
		out = append(out, f)
	}
	names := make([]string, 0, 2*len(out))
	checkExisting := false
	for _, f := range out {
		k := str(f, "fieldId")
		names = append(names, k, str(f, "name"))
		for _, prev := range original {
			if str(prev, "fieldId") == k && (str(prev, "type") != str(f, "type") || (!flag(prev, "required") && flag(f, "required"))) {
				checkExisting = true
			}
		}
		for _, tpl := range rows(nt["templates"]) {
			if str(tpl, "typeAnswerFieldId") == k && !enum(str(f, "type"), "text", "rich_text") {
				return nil, conflict("A typed answer must be a text field.")
			}
		}
	}
	for _, tpl := range rows(nt["templates"]) {
		if flag(tpl, "useCustomHtml") {
			for _, side := range []string{"frontHtml", "backHtml"} {
				if _, err := template.Sanitize(str(tpl, side), names); err != nil {
					return nil, conflict("Update references in custom templates before renaming this field.")
				}
			}
		}
	}
	if checkExisting {
		updated := cp(nt)
		updated["fields"] = out
		for _, n := range c.s.all("note") {
			if str(n, "noteTypeId") != str(nt, "noteTypeId") {
				continue
			}
			values := obj(n["fields"])
			for k := range requireEmpty {
				if v := values[k]; v != nil && v != "" {
					return nil, conflict("Choose a new field instead of changing one with saved data.")
				}
			}
			if validateFields(c, updated, values) != nil {
				return nil, conflict("Existing notes have missing or incompatible field values.")
			}
		}
	}
	nt["fields"] = out
	return withFieldUsage(c, nt), nil
}
func removeField(c *call) (any, error) {
	nt := noteType(c)
	if nt == nil {
		return nil, missing("Note type")
	}
	k := param(c.r, "fieldId")
	fs := rows(nt["fields"])
	index := slices.IndexFunc(fs, func(x M) bool { return str(x, "fieldId") == k })
	if index < 0 {
		return nil, missing("Field")
	}
	if len(fs) == 1 {
		return nil, conflict("A note type must have at least one field.")
	}
	for _, t := range rows(nt["templates"]) {
		if str(t, "typeAnswerFieldId") == k || str(t, "optionalReverseFlagFieldId") == k {
			return nil, conflict("Remove the template's reference to that field first.")
		}
		for _, side := range []string{"frontBlocks", "backBlocks"} {
			bs := []M{}
			for _, b := range rows(t[side]) {
				if str(b, "fieldId") != k {
					bs = append(bs, b)
				}
			}
			t[side] = bs
		}
		if flag(t, "useCustomHtml") {
			valid := []string{}
			for _, f := range fs {
				if str(f, "fieldId") != k {
					valid = append(valid, str(f, "name"), str(f, "fieldId"))
				}
			}
			for _, key := range []string{"frontHtml", "backHtml"} {
				if _, e := template.Sanitize(str(t, key), valid); e != nil {
					return nil, conflict("Remove the field from custom templates first.")
				}
			}
		}
	}
	nt["fields"] = slices.Delete(fs, index, index+1)
	affected := 0
	for _, n := range c.s.all("note") {
		if str(n, "noteTypeId") == str(nt, "noteTypeId") {
			f := obj(n["fields"])
			if _, ok := f[k]; ok {
				delete(f, k)
				affected++
				n["searchText"] = searchable(f, stringsOf(n["tags"]))
				n["updatedAt"] = stamp(c.now)
			}
		}
	}
	return M{"affectedNotes": affected, "noteType": withFieldUsage(c, nt)}, nil
}
func saveTemplate(c *call, updating bool) (any, error) {
	nt := noteType(c)
	if nt == nil {
		return nil, missing("Note type")
	}
	ts := rows(nt["templates"])
	k := param(c.r, "templateId")
	if updating && slices.IndexFunc(ts, func(t M) bool { return str(t, "templateId") == k }) < 0 {
		return nil, missing("Template")
	}
	if !updating && len(ts) >= 10 {
		return nil, bad("A note type supports up to 10 templates.")
	}
	name := strings.TrimSpace(str(c.in, "name"))
	if !textLimit(name, 80) {
		return nil, bad("Enter a template name.")
	}
	fieldNames := []string{}
	ids := []string{}
	for _, f := range rows(nt["fields"]) {
		fieldNames = append(fieldNames, str(f, "fieldId"), str(f, "name"))
		ids = append(ids, str(f, "fieldId"))
	}
	if !updating {
		k = id()
	}
	front, back := rows(c.in["frontBlocks"]), rows(c.in["backBlocks"])
	if len(front) > 25 || len(back) > 25 {
		return nil, bad("A template side supports up to 25 blocks.")
	}
	for _, b := range append(slices.Clone(front), back...) {
		if k := str(b, "fieldId"); k != "" && !slices.Contains(ids, k) {
			return nil, bad("A layout block references an unknown field.")
		}
	}
	t := tpl(k, name, front, back)
	for _, field := range []string{"typeAnswerFieldId", "optionalReverseFlagFieldId"} {
		if v := str(c.in, field); v != "" {
			if !slices.Contains(ids, v) {
				return nil, bad("Unknown template field.")
			}
			t[field] = v
		}
	}
	t["useCustomHtml"] = flag(c.in, "useCustomHtml")
	if flag(t, "useCustomHtml") {
		for _, side := range []string{"frontHtml", "backHtml"} {
			html, e := template.Sanitize(str(c.in, side), fieldNames)
			if e != nil {
				return nil, bad(e.Error())
			}
			t[side] = html
		}
		css, e := template.CSS(str(c.in, "css"))
		if e != nil {
			return nil, bad(e.Error())
		}
		t["css"] = css
	}
	if updating {
		for i, v := range ts {
			if str(v, "templateId") == k {
				ts[i] = t
				break
			}
		}
	} else {
		ts = append(ts, t)
	}
	nt["templates"] = ts
	for _, n := range c.s.all("note") {
		if str(n, "noteTypeId") == str(nt, "noteTypeId") && str(n, "status") == "active" && active(c.s.get("deck", str(n, "deckId"))) {
			if _, e := putNote(c, str(n, "noteId"), n); e != nil {
				return nil, e
			}
		}
	}
	if updating {
		return M{"noteType": withFieldUsage(c, nt), "missingFields": []string{}}, nil
	}
	return withFieldUsage(c, nt), nil
}
func (s *Server) editorRoutes(r chi.Router) {
	r.Get("/notes", s.handle(200, listNotes))
	r.Post("/notes", s.handle(201, func(c *call) (any, error) { seed(c); return putNote(c, id(), c.in) }))
	r.Post("/notes/bulk", s.handle(200, s.applyBulkNotes))
	r.Get("/notes/{noteId}", s.handle(200, func(c *call) (any, error) {
		n := findNote(c)
		if n == nil {
			return nil, missing("Note")
		}
		return noteOut(c, n), nil
	}))
	r.Put("/notes/{noteId}", s.handle(200, func(c *call) (any, error) {
		n := findNote(c)
		if n == nil {
			return nil, missing("Note")
		}
		return putNote(c, str(n, "noteId"), c.in)
	}))
	r.Delete("/notes/{noteId}", s.handle(200, func(c *call) (any, error) {
		n := findNote(c)
		if n == nil {
			return nil, missing("Note")
		}
		trashItem(c, n, "active")
		changeCards(c, n)
		return M{}, nil
	}))
	r.Get("/note-types", s.handle(200, func(c *call) (any, error) {
		seed(c)
		ns := []M{}
		for _, m := range c.s.all("noteType") {
			ns = append(ns, withFieldUsage(c, m))
		}
		return M{"noteTypes": ns}, nil
	}))
	r.Post("/note-types", s.handle(201, createType))
	r.Post("/note-types/{noteTypeId}/fields", s.handle(201, addField))
	r.Put("/note-types/{noteTypeId}/fields", s.handle(200, reorderFields))
	r.Delete("/note-types/{noteTypeId}/fields/{fieldId}", s.handle(200, removeField))
	r.Post("/note-types/{noteTypeId}/templates", s.handle(201, func(c *call) (any, error) { return saveTemplate(c, false) }))
	r.Put("/note-types/{noteTypeId}/templates/{templateId}", s.handle(200, func(c *call) (any, error) { return saveTemplate(c, true) }))
}
