// Package csvio is the common parser for preview and commit. Neither path
// mutates a library: callers must finish validation before writing any note.
package csvio

import (
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

const MaxBytes = 10 << 20
const MaxRows = 10000

type Field struct {
	FieldID  string `json:"fieldId"`
	Name     string `json:"name"`
	Type     string `json:"type"`
	Required bool   `json:"required"`
}
type InvalidRow struct {
	RowNumber    int    `json:"rowNumber"`
	MissingField string `json:"missingField"`
	RowSnippet   string `json:"rowSnippet"`
	Reason       string `json:"reason"`
}
type Row struct {
	Fields    map[string]any
	Tags      []string
	Primary   string
	RowNumber int
	Duplicate bool
}
type Result struct {
	Headers          []string            `json:"headers"`
	SampleRows       []map[string]string `json:"sampleRows"`
	SuggestedMapping map[string]string   `json:"suggestedMapping"`
	NewNoteCount     int                 `json:"newNoteCount"`
	DuplicateCount   int                 `json:"duplicateCount"`
	DuplicateSamples []string            `json:"duplicateSamples"`
	InvalidRows      []InvalidRow        `json:"invalidRows"`
	Rows             []Row               `json:"-"`
}

func key(s string) string { return strings.ToLower(strings.TrimSpace(s)) }
func truncate(s string, n int) string {
	for idx := range s {
		if n == 0 {
			return s[:idx]
		}
		n--
	}
	return s
}
func sep(content, delim string) (rune, error) {
	switch delim {
	case "comma":
		return ',', nil
	case "tab":
		return '\t', nil
	case "auto", "":
		// Ignore separators inside quoted headings.
		quoted := false
		for _, r := range strings.TrimLeft(content, "\r\n") {
			if r == '"' {
				quoted = !quoted
			}
			if quoted {
				continue
			}
			switch r {
			case '\t', ',':
				return r, nil
			case '\n':
				return ',', nil
			}
		}
		return ',', nil
	}
	return 0, errors.New("delimiter must be auto, comma or tab")
}

func match(headers []string, fields []Field, chosen map[string]string) (map[string]string, error) {
	byName := map[string]string{}
	for _, f := range fields {
		if f.FieldID == "" || key(f.Name) == "" {
			return nil, errors.New("invalid note field")
		}
		byName[key(f.Name)] = f.FieldID
		byName[key(f.FieldID)] = f.FieldID
	}
	if byName["tags"] == "" {
		byName["tags"] = "tags"
	}
	out := map[string]string{}
	for _, h := range headers {
		out[h] = ""
	}
	used := map[string]bool{}
	if len(chosen) > 0 {
		for h, v := range chosen {
			if _, ok := out[h]; !ok {
				return nil, fmt.Errorf("unknown column %q", h)
			}
			if v == "" {
				continue
			}
			id := byName[key(v)]
			if id == "" {
				return nil, fmt.Errorf("column %q maps to an unknown field", h)
			}
			if used[id] {
				return nil, fmt.Errorf("field %q is mapped twice", v)
			}
			used[id] = true
			out[h] = id
		}
		return out, nil
	}
	// Prefer exact matches before aliases: "Front,Word" must not override Front.
	for _, h := range headers {
		if id := byName[key(h)]; id != "" && !used[id] {
			out[h] = id
			used[id] = true
		}
	}
	aliases := [][]string{{"front", "question", "word", "term", "prompt", "expression"}, {"back", "answer", "definition", "translation", "meaning"}, {"example", "example sentence", "sentence"}}
	for _, h := range headers {
		if out[h] != "" {
			continue
		}
		for _, group := range aliases {
			found := false
			for _, name := range group {
				if name == key(h) {
					found = true
				}
			}
			if !found {
				continue
			}
			for _, name := range group {
				if id := byName[name]; id != "" && !used[id] {
					out[h] = id
					used[id] = true
					break
				}
			}
		}
	}
	return out, nil
}

var exportedMedia = regexp.MustCompile(`^media/([A-Za-z0-9_-]+)\.(jpg|png|gif|webp|mp3|wav|m4a|ogg|webm)$`)
var tagRE = regexp.MustCompile(`^[\p{L}0-9_-]{1,40}$`)

func split(s string) []string {
	var values []string
	for _, item := range strings.FieldsFunc(s, func(r rune) bool { return r == ',' || r == ';' || r == '|' || r == '\n' }) {
		if item = strings.TrimSpace(item); item != "" {
			values = append(values, item)
		}
	}
	return values
}
func cell(f Field, s string) (any, string) {
	if s == "" {
		if f.Required {
			return nil, "required value is missing"
		}
		return nil, ""
	}
	if utf8.RuneCountInString(s) > 4000 {
		return nil, "value exceeds 4000 characters"
	}
	switch f.Type {
	case "number":
		n, err := strconv.ParseFloat(s, 64)
		if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
			return nil, "expected a number"
		}
		return n, ""
	case "list":
		var items []string
		if strings.HasPrefix(s, "[") {
			// Flash Go's CSV export preserves arrays as JSON strings.
			if err := json.Unmarshal([]byte(s), &items); err != nil {
				return nil, "expected a JSON list of strings"
			}
		} else {
			items = split(s)
		}
		if len(items) > 50 || (f.Required && len(items) == 0) {
			return nil, "expected 1–50 list items"
		}
		values := make([]any, 0, len(items))
		for _, item := range items {
			if len(item) > 512 {
				return nil, "list item is too long"
			}
			values = append(values, item)
		}
		return values, ""
	case "image", "audio":
		// Only pass through opaque IDs: the note service verifies that the
		// asset belongs to the learner, is complete and has the correct kind.
		if m := exportedMedia.FindStringSubmatch(s); m != nil {
			return m[1], ""
		}
		if strings.ContainsAny(s, "/\\:") {
			return nil, "choose an existing media ID"
		}
		return s, ""
	default:
		return s, ""
	}
}

// Preview accepts column names mapped to field IDs (or field names).
// Omit mapping for automatic suggestions. Existing contains active primary
// text values from the destination deck only. Row numbers are file lines.
func Preview(content, delimiter string, mapping map[string]string, fields []Field, existing []string) (*Result, error) {
	if len(content) > MaxBytes {
		return nil, errors.New("CSV or TSV file exceeds 10 MB")
	}
	if !utf8.ValidString(content) || strings.ContainsRune(content, 0) {
		return nil, errors.New("save the file as UTF-8 without NUL characters")
	}
	if len(fields) == 0 || len(fields) > 25 {
		return nil, errors.New("choose a note type with 1–25 fields")
	}
	content = strings.TrimPrefix(content, "\ufeff")
	delim, err := sep(content, delimiter)
	if err != nil {
		return nil, err
	}
	r := csv.NewReader(strings.NewReader(content))
	r.Comma = delim
	r.FieldsPerRecord = -1
	headers, err := r.Read()
	if err != nil || len(headers) > 100 {
		return nil, errors.New("provide a CSV or TSV header with 1–100 column names")
	}
	names := map[string]bool{}
	for i, h := range headers {
		headers[i] = strings.TrimSpace(h)
		if key(h) == "" || names[key(h)] || utf8.RuneCountInString(h) > 160 || strings.ContainsAny(h, "\r\n") {
			return nil, errors.New("use unique, non-empty column names of at most 160 characters")
		}
		names[key(h)] = true
	}
	matched, err := match(headers, fields, mapping)
	if err != nil {
		return nil, err
	}
	result := &Result{Headers: headers, SuggestedMapping: matched, SampleRows: []map[string]string{}, InvalidRows: []InvalidRow{}, DuplicateSamples: []string{}}
	seen := make(map[string]bool, len(existing))
	for _, s := range existing {
		seen[key(truncate(strings.TrimSpace(s), 200))] = true
	}
	primary := fields[0].FieldID
	for _, f := range fields {
		if f.Type == "text" || f.Type == "rich_text" {
			primary = f.FieldID
			break
		}
	}
	for count := 0; ; count++ {
		record, err := r.Read()
		if err == io.EOF {
			if count == 0 {
				return nil, errors.New("include at least one data row after the header")
			}
			break
		}
		if err != nil {
			return nil, fmt.Errorf("invalid CSV or TSV: %w", err)
		}
		if count >= MaxRows {
			return nil, fmt.Errorf("import at most %d notes at once", MaxRows)
		}
		line, _ := r.FieldPos(0)
		sample := map[string]string{}
		values := map[string]string{}
		for i, h := range headers {
			if i < len(record) {
				if count < 5 {
					sample[h] = truncate(record[i], 200)
				}
				if id := matched[h]; id != "" {
					values[id] = strings.TrimSpace(record[i])
				}
			}
		}
		if count < 5 {
			result.SampleRows = append(result.SampleRows, sample)
		}
		row := Row{Fields: map[string]any{}, RowNumber: line, Primary: truncate(values[primary], 200)}
		issue := InvalidRow{RowNumber: line}
		if len(record) > len(headers) {
			issue.Reason = "more values than headers"
		}
		for _, f := range fields {
			if issue.Reason != "" {
				break
			}
			v, reason := cell(f, values[f.FieldID])
			if reason != "" {
				issue.MissingField = f.Name
				issue.Reason = reason
				break
			}
			if v != nil {
				row.Fields[f.FieldID] = v
			}
		}
		if issue.Reason == "" && len(row.Fields) == 0 {
			issue.Reason = "map at least one non-empty field"
		}
		if issue.Reason == "" && values["tags"] != "" {
			for _, part := range split(values["tags"]) {
				row.Tags = append(row.Tags, strings.Fields(part)...)
			}
			for _, tag := range row.Tags {
				if len(row.Tags) > 20 || !tagRE.MatchString(tag) {
					issue.MissingField = "Tags"
					issue.Reason = "use up to 20 valid tags"
					break
				}
			}
		}
		if issue.Reason != "" {
			issue.RowSnippet = truncate(strings.Join(record, " · "), 120)
			result.InvalidRows = append(result.InvalidRows, issue)
			continue
		}
		if p := key(row.Primary); p != "" {
			row.Duplicate = seen[p]
			seen[p] = true
		}
		if row.Duplicate {
			result.DuplicateCount++
			if len(result.DuplicateSamples) < 5 {
				result.DuplicateSamples = append(result.DuplicateSamples, row.Primary)
			}
		} else {
			result.NewNoteCount++
		}
		result.Rows = append(result.Rows, row)
	}
	return result, nil
}
