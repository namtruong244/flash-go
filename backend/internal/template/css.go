package template

import (
	"errors"
	"regexp"
	"strings"
	"unicode/utf8"
)

// Keep a small CSS grammar instead of trying to strip a list of dangerous
// URL spellings. No at-rules, escapes, pseudo selectors, attribute selectors,
// arbitrary functions, custom properties, positioning or external resources.
var (
	selector    = regexp.MustCompile(`^([A-Za-z][\w-]*)?(\.[A-Za-z_][\w-]*)*$`)
	property    = regexp.MustCompile(`^(color|background(-color)?|border(-(top|bottom|left|right))?(-(radius|color|width|style))?|font(-(size|weight|style|family))?|line-height|letter-spacing|word-spacing|text-(align|decoration|transform)|white-space|overflow-wrap|word-break|padding(-(top|bottom|left|right))?|margin(-(top|bottom|left|right))?|display|gap|max-width|width|height|opacity|vertical-align|list-style-type)$`)
	simpleValue = regexp.MustCompile(`^[-#A-Za-z0-9.,% ]{1,160}$`)
	colorValue  = regexp.MustCompile(`^(rgb|rgba|hsl|hsla)\([0-9.,% /+-]{1,64}\)$`)
	familyValue = regexp.MustCompile(`^[-a-zA-Z0-9 "',]{1,160}$`)
	comments    = regexp.MustCompile(`(?s)/\*.*?\*/`)
)

func scope(s string) string {
	parts := strings.Fields(s)
	if len(parts) == 0 || len(parts) > 10 {
		return ""
	}
	for _, p := range parts {
		if !selector.MatchString(p) {
			return ""
		}
		tag, _, _ := strings.Cut(strings.ToLower(p), ".")
		if tag == "body" || tag == "html" || tag == "head" {
			return ""
		}
	}
	if parts[0] != ".flash-card" {
		parts = append([]string{".flash-card"}, parts...)
	}
	return strings.Join(parts, " ")
}

func declarations(body string) string {
	var allowed []string
	for _, item := range strings.Split(body, ";") {
		name, val, ok := strings.Cut(item, ":")
		name = strings.ToLower(strings.TrimSpace(name))
		val = strings.TrimSpace(val)
		if !ok || !property.MatchString(name) {
			continue
		}
		if simpleValue.MatchString(val) || colorValue.MatchString(val) || (name == "font-family" && familyValue.MatchString(val)) {
			allowed = append(allowed, name+": "+val+";")
		}
	}
	return strings.Join(allowed, " ")
}

// CSS scopes every allowed selector to a .flash-card inside the client's
// shadow root. The output is suitable as the textContent of a style element.
func CSS(css string) (string, error) {
	if !utf8.ValidString(css) || utf8.RuneCountInString(css) > maxLength {
		return "", errors.New("CSS must be UTF-8 and at most 16384 characters")
	}
	css = strings.TrimSpace(comments.ReplaceAllString(css, ""))
	var output strings.Builder
	for css != "" {
		selectors, tail, ok := strings.Cut(css, "{")
		if !ok {
			return "", errors.New("expected a CSS rule")
		}
		contents, rest, ok := strings.Cut(tail, "}")
		if !ok || strings.ContainsAny(contents, "{") || strings.Contains(selectors, "}") {
			return "", errors.New("nested or unbalanced CSS rules")
		}
		css = strings.TrimSpace(rest)
		body := declarations(contents)
		if body == "" {
			continue
		}
		var local []string
		for _, part := range strings.Split(selectors, ",") {
			if sel := scope(part); sel != "" {
				local = append(local, sel)
			}
		}
		if len(local) > 0 {
			output.WriteString(strings.Join(local, ", ") + " { " + body + " }\n")
		}
	}
	if output.Len() > maxLength {
		return "", errors.New("scoped CSS exceeds 16384 characters")
	}
	return output.String(), nil
}
