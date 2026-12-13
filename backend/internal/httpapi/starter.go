package httpapi

import (
	_ "embed"
	"os"
	"strings"
)

//go:embed seed-media/hummingbird.jpg
var starterImage []byte

const starterImageName = "hummingbird.jpg"

func starterAsset(m M) []byte {
	if str(m, "source") == "starter_seed" && str(m, "filename") == starterImageName {
		return starterImage
	}
	return nil
}
func starterSamples(c *call, did, lang string) error {
	if lang != "starter_english" && lang != "starter_japanese" {
		return nil
	}
	public := strings.TrimRight(os.Getenv("ALLOWED_ORIGIN"), "/")
	if public == "" {
		public = "http://127.0.0.1:5173"
	}
	if c.demo != nil {
		public = c.demo.origin
	}
	mid := id()
	c.s.set("media", mid, M{"mediaId": mid, "kind": "image", "mimeType": "image/jpeg", "sizeBytes": len(starterImage), "filename": starterImageName, "publicUrl": public + "/assets/generated-1.jpg", "source": "starter_seed", "complete": true, "createdAt": stamp(c.now)})
	pin := func(idx int, text string, ax, ay, bx, by float64) M {
		return M{"labelIndex": idx, "text": text, "anchorX": ax, "anchorY": ay, "badgeX": bx, "badgeY": by}
	}
	clozeText, answer, hint := "I finally {{c1::figured out::understood}} how it works.", "figured out", "understood"
	front, back, example := "to interrupt an activity briefly", "take a break", "After two hours, let's take a break."
	a, b := "hummingbird", "a small bird that can hover"
	labels := []M{pin(1, "beak", .30, .41, .17, .25), pin(2, "wing", .76, .27, .89, .20), pin(3, "tail", .70, .75, .88, .77)}
	if lang == "starter_japanese" {
		clozeText, answer, hint = "えきで {{c1::待って::wait}} います。", "待って", "wait"
		front, back, example = "water", "みず", "みずを おねがいします。"
		a, b = "ハチドリ", "hummingbird"
		labels = []M{pin(1, "くちばし", .30, .41, .17, .25), pin(2, "つばさ", .76, .27, .89, .20), pin(3, "お", .70, .75, .88, .77)}
	}
	samples := []M{
		{"noteTypeId": "basic_reversed", "fields": M{"front": a, "back": b}},
		{"noteTypeId": "type_answer", "fields": M{"front": front, "back": back, "example": example}},
		{"noteTypeId": "cloze", "fields": M{"front": clozeText, "back": ""}, "clozeConfig": M{"gaps": []M{{"gapIndex": 1, "answer": answer, "hint": hint, "shuffleChoices": true}}}},
		{"noteTypeId": "image_occlusion", "fields": M{"front": a, "image": mid}, "occlusionConfig": M{"imageMediaId": mid, "hideOtherLabels": false, "labels": labels}},
	}
	if lang == "starter_japanese" {
		samples = append(samples, M{"noteTypeId": "kanji_builder", "fields": M{"front": "図書館", "back": "library", "reading": "としょかん"},
			"kanjiConfig": M{"targetWord": "図書館", "shuffleTiles": true, "distractors": []M{
				{"kanji": "固", "gloss": "solid", "similarityType": "shape", "targetIndex": 0, "pinned": false},
				{"kanji": "筆", "gloss": "brush", "similarityType": "meaning", "targetIndex": 1, "pinned": false},
				{"kanji": "室", "gloss": "room", "similarityType": "meaning", "targetIndex": 2, "pinned": false},
				{"kanji": "国", "gloss": "country", "similarityType": "shape", "targetIndex": 0, "pinned": false},
				{"kanji": "食", "gloss": "eat", "similarityType": "radical", "targetIndex": 2, "pinned": false},
			}, "targetGlosses": []M{{"kanji": "図", "reading": "と", "gloss": "diagram"}, {"kanji": "書", "reading": "しょ", "gloss": "writing"}, {"kanji": "館", "reading": "かん", "gloss": "public building"}}}})
	}
	for _, n := range samples {
		n["deckId"] = did
		if _, e := putNote(c, id(), normalizeStarter(n)); e != nil {
			return e
		}
	}
	return nil
}

func normalizeStarter(m M) M { return asMap(m) }
