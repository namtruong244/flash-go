package auth

import (
	"net/mail"
	"strings"
)

// Allowlisting controls admission only; it never substitutes for proof of
// account ownership. Never auto-confirm an address in the pre-signup trigger.
func normalizedAddress(raw string) string {
	email := strings.ToLower(strings.TrimSpace(raw))
	if len(email) == 0 || len(email) > 254 {
		return ""
	}
	a, err := mail.ParseAddress(email)
	if err != nil || a.Address != email || a.Name != "" {
		return ""
	}
	return email
}

// AllowedEmail permits any valid email when no list is set. A nonempty but
// malformed list, e.g. a comma alone, must not accidentally open enrollment.
func AllowedEmail(raw, allowlist string) bool {
	email := normalizedAddress(raw)
	if email == "" {
		return false
	}
	if strings.TrimSpace(allowlist) == "" {
		return true
	}
	for _, entry := range strings.Split(allowlist, ",") {
		if normalizedAddress(entry) == email {
			return true
		}
	}
	return false
}
