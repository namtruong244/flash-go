package auth

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	cognito "github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider"
	"github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider/types"
	"github.com/aws/smithy-go"
)

// Email OTP is opt-in for existing users of pools configured for native
// USER_AUTH, EMAIL_OTP, 10-minute session validity and a public client.
// Leave it off on the default free-tier pool. Cognito delivers, rate-limits,
// verifies and consumes codes; Flash Go never generates or saves a code.
type otpProvider interface {
	start(ctx context.Context, clientID, email string) (string, error)
	finish(ctx context.Context, clientID, email, session, code string) (*types.AuthenticationResultType, error)
	userEmail(ctx context.Context, token, sub string) string
}

type cognitoOTP struct{ client *cognito.Client }

func newOTPProvider(region string, httpClient *http.Client) otpProvider {
	// No AWS identity required to invoke Cognito's public user-pool endpoints.
	// Avoid replaying challenge requests automatically on ambiguous failures.
	return cognitoOTP{cognito.NewFromConfig(aws.Config{Region: region, Credentials: aws.AnonymousCredentials{}, HTTPClient: httpClient, RetryMaxAttempts: 1})}
}

func (p cognitoOTP) start(ctx context.Context, clientID, email string) (string, error) {
	resp, err := p.client.InitiateAuth(ctx, &cognito.InitiateAuthInput{
		AuthFlow: types.AuthFlowTypeUserAuth, ClientId: aws.String(clientID),
		AuthParameters: map[string]string{"USERNAME": email, "PREFERRED_CHALLENGE": "EMAIL_OTP"},
	})
	if err != nil {
		return "", err
	}
	if resp.ChallengeName != types.ChallengeNameTypeEmailOtp || aws.ToString(resp.Session) == "" {
		return "", ErrUnauthorized
	}
	return *resp.Session, nil
}

func (p cognitoOTP) finish(ctx context.Context, clientID, email, session, code string) (*types.AuthenticationResultType, error) {
	resp, err := p.client.RespondToAuthChallenge(ctx, &cognito.RespondToAuthChallengeInput{
		ClientId: aws.String(clientID), ChallengeName: types.ChallengeNameTypeEmailOtp,
		Session: aws.String(session), ChallengeResponses: map[string]string{"USERNAME": email, "EMAIL_OTP_CODE": code},
	})
	if err != nil {
		return nil, err
	}
	if resp.AuthenticationResult == nil || aws.ToString(resp.AuthenticationResult.AccessToken) == "" {
		return nil, ErrUnauthorized
	}
	return resp.AuthenticationResult, nil
}

func (p cognitoOTP) userEmail(ctx context.Context, token, sub string) string {
	user, err := p.client.GetUser(ctx, &cognito.GetUserInput{AccessToken: aws.String(token)})
	if err != nil {
		return ""
	}
	attrs := map[string]string{}
	for _, a := range user.UserAttributes {
		attrs[aws.ToString(a.Name)] = aws.ToString(a.Value)
	}
	if attrs["sub"] != sub || attrs["email_verified"] != "true" {
		return ""
	}
	return normalizedAddress(attrs["email"])
}

type challenge struct {
	Session string `json:"session"`
	Expires int64  `json:"expires"`
}

var otpCode = regexp.MustCompile(`^[0-9]{6}$`)

// Bind the provider's opaque session to this email, pool and client without
// relying on cookies or a warm Lambda. Use domain-separated associated data.
func (v *Verifier) challengeBox(email string) (cipher.AEAD, []byte, error) {
	if len(v.cfg.AESKey) != 32 {
		return nil, nil, ErrUnauthorized
	}
	block, err := aes.NewCipher(v.cfg.AESKey)
	if err != nil {
		return nil, nil, err
	}
	box, err := cipher.NewGCM(block)
	return box, []byte("flash-go:otp:v1:" + v.issuer + ":" + v.cfg.ClientID + ":" + email), err
}
func (v *Verifier) seal(email, session string, expiry time.Time) (string, error) {
	box, aad, err := v.challengeBox(email)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, box.NonceSize())
	if _, err = rand.Read(nonce); err != nil {
		return "", err
	}
	b, err := json.Marshal(challenge{session, expiry.Unix()})
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(box.Seal(nonce, nonce, b, aad)), nil
}
func (v *Verifier) open(email, encoded string) (challenge, error) {
	box, aad, err := v.challengeBox(email)
	if err != nil {
		return challenge{}, err
	}
	b, err := base64.RawURLEncoding.Strict().DecodeString(encoded)
	if err != nil || len(b) <= box.NonceSize()+box.Overhead() {
		return challenge{}, ErrUnauthorized
	}
	n := box.NonceSize()
	plain, err := box.Open(nil, b[:n], b[n:], aad)
	var c challenge
	if err != nil || json.Unmarshal(plain, &c) != nil || c.Session == "" {
		return challenge{}, ErrUnauthorized
	}
	return c, nil
}

func otpResponse(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
func otpError(w http.ResponseWriter, status int, code, message string) {
	otpResponse(w, status, map[string]any{"code": code, "message": message, "details": map[string]any{}})
}
func otpExpired(w http.ResponseWriter) {
	otpError(w, 410, "CODE_EXPIRED", "This code expired. Request a new code to continue.")
}
func otpFailure(w http.ResponseWriter, err error) {
	var apiErr smithy.APIError
	if errors.As(err, &apiErr) {
		switch apiErr.ErrorCode() {
		case "ExpiredCodeException":
			otpExpired(w)
			return
		case "TooManyRequestsException", "TooManyFailedAttemptsException", "LimitExceededException":
			otpError(w, 429, "RATE_LIMITED", "Please wait before trying again.")
			return
		}
	}
	otpError(w, 403, "CODE_REJECTED", "Unable to sign in. Check the code or request a new one.")
}

// EmailOTP serves only POST /auth/email-otp/{request,verify}.
func (v *Verifier) EmailOTP(w http.ResponseWriter, r *http.Request) {
	if v.CheckOrigin(r) != nil {
		otpError(w, 403, "FORBIDDEN", "Forbidden.")
		return
	}
	if r.Method != http.MethodPost {
		otpError(w, 405, "METHOD_NOT_ALLOWED", "Use POST.")
		return
	}
	if !v.cfg.EmailOTP || v.otp == nil {
		otpError(w, 403, "OTP_DISABLED", "Email sign-in is disabled. Continue with Google.")
		return
	}
	var body struct{ Email, Code, Challenge string }
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384))
	dec.DisallowUnknownFields()
	if dec.Decode(&body) != nil || dec.Decode(&struct{}{}) != io.EOF {
		otpError(w, 400, "BAD_REQUEST", "Invalid sign-in request.")
		return
	}
	email := normalizedAddress(body.Email)
	if !AllowedEmail(email, v.cfg.AllowedEmails) {
		otpError(w, 403, "INVITATION_ONLY", "Flash Go is invitation-only. Please use an invited email address.")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	if strings.HasSuffix(r.URL.Path, "/email-otp/request") {
		expires := time.Now().Add(10 * time.Minute)
		session, err := v.otp.start(ctx, v.cfg.ClientID, email)
		if err != nil {
			otpFailure(w, err)
			return
		}
		token, err := v.seal(email, session, expires)
		if err != nil {
			otpError(w, 503, "OTP_UNAVAILABLE", "Email sign-in is unavailable.")
			return
		}
		otpResponse(w, 202, map[string]string{"challenge": token})
		return
	}
	if !strings.HasSuffix(r.URL.Path, "/email-otp/verify") || !otpCode.MatchString(body.Code) {
		otpError(w, 400, "INVALID_CODE", "Enter a six-digit code.")
		return
	}
	c, err := v.open(email, body.Challenge)
	if err != nil {
		otpFailure(w, err)
		return
	}
	if time.Now().Unix() >= c.Expires {
		otpExpired(w)
		return
	}
	tokens, err := v.otp.finish(ctx, v.cfg.ClientID, email, c.Session, body.Code)
	if err != nil {
		otpFailure(w, err)
		return
	}
	otpResponse(w, 200, map[string]any{
		"accessToken": tokens.AccessToken, "refreshToken": tokens.RefreshToken,
		"idToken": tokens.IdToken, "expiresIn": tokens.ExpiresIn,
	})
}
