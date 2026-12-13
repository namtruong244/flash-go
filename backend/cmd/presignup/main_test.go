package main

import (
	"strings"
	"testing"

	"github.com/aws/aws-lambda-go/events"
)

func TestPreSignup(t *testing.T) {
	t.Setenv("ALLOWED_EMAILS", "first@example.com, LEARNER@example.com ")
	ev := events.CognitoEventUserPoolsPreSignup{}
	ev.Request.UserAttributes = map[string]string{"email": "learner@example.com"}
	got, err := handle(ev)
	if err != nil || got.Response.AutoConfirmUser || got.Response.AutoVerifyEmail {
		t.Fatal("Expected exact membership but no automatic confirmation")
	}
	for _, email := range []string{"other@example.com", "first@example.com.invalid", "", "Not an address", "Name <first@example.com>"} {
		ev.Request.UserAttributes["email"] = email
		if _, err = handle(ev); err == nil || !strings.Contains(err.Error(), "invitation-only") {
			t.Errorf("expected denial of %q", email)
		}
	}
	t.Setenv("ALLOWED_EMAILS", "")
	ev.Request.UserAttributes["email"] = "nominee@example.com"
	if _, err = handle(ev); err != nil {
		t.Error(err)
	}
}
