// Package template implements Flash Go's deliberately small, non-executable
// Mustache dialect. It has no partials, lambdas, raw values or recursion.
package template

import (
	"errors"
	"fmt"
	"html"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/microcosm-cc/bluemonday"
)

const maxLength = 16384

var policy = func() *bluemonday.Policy {
	p := bluemonday.NewPolicy()
	p.AllowElements("article", "section", "div", "span", "p", "aside", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "s", "del", "u", "small", "mark", "br", "hr", "ol", "ul", "li", "blockquote", "q", "pre", "code", "ruby", "rt", "rp", "sub", "sup", "kbd", "table", "thead", "tbody", "tr", "th", "td")
	p.AllowAttrs("class").Matching(regexp.MustCompile(`^[A-Za-z0-9_ -]{1,120}$`)).Globally()
	p.AllowAttrs("lang").Matching(regexp.MustCompile(`^[A-Za-z-]{2,20}$`)).Globally()
	return p
}()

type token struct {
	op    byte
	value string
}

func parse(s string, fields map[string]string) ([]token, error) {
	tokens := []token{}
	stack := []string{}
	var missing []string
	seenMissing := map[string]bool{}
	for len(s) > 0 {
		literal, rest, found := strings.Cut(s, "{{")
		if strings.Contains(literal, "}}") {
			return nil, errors.New("unexpected closing braces")
		}
		if literal != "" {
			tokens = append(tokens, token{0, literal})
		}
		if !found {
			break
		}
		tag, tail, closed := strings.Cut(rest, "}}")
		if !closed || strings.ContainsAny(tag, "{}") || strings.HasPrefix(tail, "}") {
			return nil, errors.New("malformed field placeholder")
		}
		tag = strings.TrimSpace(tag)
		kind := byte('=')
		if tag != "" && strings.ContainsRune("#^/", rune(tag[0])) {
			kind = tag[0]
			tag = strings.TrimSpace(tag[1:])
		}
		if tag == "" {
			return nil, errors.New("empty field placeholder")
		}
		if _, ok := fields[tag]; !ok && !seenMissing[tag] {
			missing = append(missing, tag)
			seenMissing[tag] = true
		}
		switch kind {
		case '#', '^':
			if len(stack) >= 32 {
				return nil, errors.New("template sections nested too deeply")
			}
			stack = append(stack, tag)
		case '/':
			if len(stack) == 0 || stack[len(stack)-1] != tag {
				return nil, fmt.Errorf("unexpected end of section %q", tag)
			}
			stack = stack[:len(stack)-1]
		}
		tokens = append(tokens, token{kind, tag})
		s = tail
	}
	if len(stack) > 0 {
		return nil, fmt.Errorf("unclosed section %q", stack[len(stack)-1])
	}
	if len(missing) > 0 {
		return nil, fmt.Errorf("unknown fields: %s", strings.Join(missing, ", "))
	}
	return tokens, nil
}

// Sanitize checks references before and after HTML filtering. A forbidden tag
// can contain half a conditional; the surviving source must still be valid.
func Sanitize(src string, fields []string) (string, error) {
	if !utf8.ValidString(src) || utf8.RuneCountInString(src) > maxLength {
		return "", errors.New("HTML must be UTF-8 and at most 16384 characters")
	}
	names := make(map[string]string, len(fields))
	for _, f := range fields {
		names[f] = ""
	}
	if _, err := parse(src, names); err != nil {
		return "", err
	}
	clean := policy.Sanitize(src)
	if utf8.RuneCountInString(clean) > maxLength {
		return "", errors.New("sanitized HTML exceeds 16384 characters")
	}
	_, err := parse(clean, names)
	if err != nil {
		return "", err
	}
	return clean, nil
}

// Render expects an entry for every defined field, including empty ones.
func Render(src string, fields map[string]string) (string, error) {
	names := make([]string, 0, len(fields))
	for name := range fields {
		names = append(names, name)
	}
	clean, err := Sanitize(src, names)
	if err != nil {
		return "", err
	}
	tokens, err := parse(clean, fields)
	if err != nil {
		return "", err
	}
	visible := []bool{true}
	var out strings.Builder
	for _, t := range tokens {
		show := visible[len(visible)-1]
		switch t.op {
		case '#', '^':
			present := strings.TrimSpace(fields[t.value]) != ""
			visible = append(visible, show && (present == (t.op == '#')))
		case '/':
			visible = visible[:len(visible)-1]
		case '=':
			if show {
				value := fields[t.value]
				if utf8.RuneCountInString(value) > 4000 {
					return "", errors.New("field exceeds 4000 characters")
				}
				out.WriteString(html.EscapeString(value))
			}
		default:
			if show {
				out.WriteString(t.value)
			}
		}
		if out.Len() > 1<<20 {
			return "", errors.New("rendered card is too large")
		}
	}
	return policy.Sanitize(out.String()), nil
}
