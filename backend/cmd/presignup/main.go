// Command presignup is the Cognito Pre Sign-up trigger for Flash Go.
package main

import (
	"errors"
	"os"

	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-lambda-go/lambda"
	"github.com/namtruong244/flash-go/backend/internal/auth"
)

func handle(event events.CognitoEventUserPoolsPreSignup) (events.CognitoEventUserPoolsPreSignup, error) {
	if !auth.AllowedEmail(event.Request.UserAttributes["email"], os.Getenv("ALLOWED_EMAILS")) {
		return event, errors.New("Flash Go is invitation-only. Please use an invited email address.")
	}
	// Let Cognito (or the federated IdP) verify the address.
	return event, nil
}

func main() { lambda.Start(handle) }
