package auth

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider/types"
)

func TestEmailOTP(t *testing.T) {
	cfg := configForTest()
	v, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	call := func(action string, body map[string]string, status int) map[string]any {
		t.Helper()
		b, _ := json.Marshal(body)
		r := httptest.NewRequest("POST", "/v1/auth/email-otp/"+action, bytes.NewReader(b))
		r.Header.Set("X-Origin-Verify", "testing")
		w := httptest.NewRecorder()
		v.EmailOTP(w, r)
		if w.Code != status || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("status=%d body=%s", w.Code, w.Body)
		}
		var result map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	const email = "learner@example.com"
	const session = "fake-cognito-session"
	body := map[string]string{"email": email}
	if got := call("request", body, 403); got["code"] != "OTP_DISABLED" {
		t.Error("OTP must be opt-in")
	}
	cfg.EmailOTP = true
	cfg.AESKey = bytes.Repeat([]byte{9}, 32)
	v, err = New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	v.http.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
		n++
		if r.URL.Host != "cognito-idp.ap-southeast-1.amazonaws.com" || r.Header.Get("Authorization") != "" {
			t.Fatal("expected unsigned Cognito request to configured region")
		}
		var in struct {
			AuthFlow, ChallengeName, ClientID, Session string
			AuthParameters, ChallengeResponses         map[string]string
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			t.Fatal(err)
		}
		var out *http.Response
		switch r.Header.Get("X-Amz-Target") {
		case "AWSCognitoIdentityProviderService.InitiateAuth":
			if in.ClientID != cfg.ClientID || in.AuthFlow != "USER_AUTH" || in.AuthParameters["PREFERRED_CHALLENGE"] != "EMAIL_OTP" || in.AuthParameters["USERNAME"] != email {
				t.Fatal("incorrect challenge request")
			}
			out = response(map[string]any{"Session": session, "ChallengeName": "EMAIL_OTP"})
		case "AWSCognitoIdentityProviderService.RespondToAuthChallenge":
			if in.ClientID != cfg.ClientID || in.ChallengeName != "EMAIL_OTP" || in.Session != session || in.ChallengeResponses["EMAIL_OTP_CODE"] != "123456" || in.ChallengeResponses["USERNAME"] != email {
				t.Fatal("incorrect challenge response")
			}
			out = response(map[string]any{"AuthenticationResult": map[string]any{"AccessToken": "example", "ExpiresIn": 3600}})
		default:
			t.Fatal("unexpected Cognito call")
		}
		out.Header = http.Header{"Content-Type": {"application/x-amz-json-1.1"}}
		return out, nil
	})
	call("request", map[string]string{"email": "other@example.com"}, 403)
	if n != 0 {
		t.Error("uninvited email reached provider")
	}
	got := call("request", body, 202)
	ch, ok := got["challenge"].(string)
	if !ok || ch == "" || strings.Contains(ch, session) {
		t.Fatal("not an opaque challenge")
	}
	opened, err := v.open(email, ch)
	remaining := time.Until(time.Unix(opened.Expires, 0))
	if err != nil || opened.Session != session || remaining > 10*time.Minute || remaining < 9*time.Minute {
		t.Fatalf("session not sealed for 10 minutes: %s", remaining)
	}
	if _, err := v.open("different@example.com", ch); err == nil {
		t.Error("challenge not bound to user")
	}
	expired, err := v.seal(email, session, time.Now().Add(-time.Second))
	if err != nil {
		t.Fatal(err)
	}
	body["challenge"] = expired
	body["code"] = "123456"
	if out := call("verify", body, 410); out["code"] != "CODE_EXPIRED" {
		t.Error("wrong expiry response")
	}
	body["challenge"] = ch
	body["code"] = "123"
	call("verify", body, 400)
	if n != 1 {
		t.Error("invalid requests hit provider")
	}
	body["code"] = "123456"
	result := call("verify", body, 200)
	if n != 2 || result["accessToken"] != "example" || result["expiresIn"] != float64(3600) {
		t.Error("missing auth response")
	}
}

func TestOTPLimits(t *testing.T) {
	for status, err := range map[int]error{429: &types.TooManyRequestsException{}, 410: &types.ExpiredCodeException{}, 403: &types.CodeMismatchException{}} {
		w := httptest.NewRecorder()
		otpFailure(w, err)
		if w.Code != status {
			t.Errorf("expected %d, got %d", status, w.Code)
		}
	}
}
