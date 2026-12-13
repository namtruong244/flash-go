// Package auth verifies Cognito access tokens and protects the CloudFront
// origin. After verification the HTTP layer must also check device revocation.
package auth

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

var (
	ErrOrigin       = errors.New("invalid origin")
	ErrUnauthorized = errors.New("invalid or expired access token")
	ErrNotAllowed   = errors.New("Flash Go is invitation-only")
	regionPattern   = regexp.MustCompile(`^[a-z]{2}(-[a-z]+)+-[0-9]+$`)
	poolPattern     = regexp.MustCompile(`^[A-Za-z0-9]+$`)
	subjectPattern  = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)
)

type Config struct {
	Region, UserPoolID, ClientID, Domain string
	OriginVerify, AllowedEmails          string
	Lambda, DevAuth, EmailOTP            bool
	AESKey                               []byte
}

type Identity struct {
	UserID, Email, TokenFamily string
}

type Verifier struct {
	cfg        Config
	issuer     string
	http       *http.Client
	keys       keyCache
	otp        otpProvider
	emailMu    sync.Mutex
	emailCache map[[32]byte]cachedEmail
}

type cachedEmail struct {
	email string
	until time.Time
}

func NewFromEnv(lambda bool) (*Verifier, error) {
	cfg := Config{
		Region: os.Getenv("AWS_REGION"), UserPoolID: os.Getenv("COGNITO_USER_POOL_ID"),
		ClientID: os.Getenv("COGNITO_CLIENT_ID"), Domain: os.Getenv("COGNITO_DOMAIN"),
		AllowedEmails: os.Getenv("ALLOWED_EMAILS"), OriginVerify: os.Getenv("ORIGIN_VERIFY"),
		Lambda: lambda, DevAuth: os.Getenv("FLASH_GO_DEV_AUTH") == "1",
		EmailOTP: os.Getenv("COGNITO_EMAIL_OTP") == "1",
	}
	if cfg.EmailOTP {
		var err error
		cfg.AESKey, err = base64.StdEncoding.DecodeString(os.Getenv("AES_KEY"))
		if err != nil {
			return nil, errors.New("invalid AES_KEY encoding")
		}
	}
	return New(cfg)
}

func New(cfg Config) (*Verifier, error) {
	cfg.Lambda = cfg.Lambda || os.Getenv("AWS_LAMBDA_RUNTIME_API") != "" || os.Getenv("AWS_LAMBDA_FUNCTION_NAME") != ""
	if cfg.Lambda && (cfg.DevAuth || strings.TrimSpace(cfg.OriginVerify) == "") {
		return nil, errors.New("Lambda requires ORIGIN_VERIFY and forbids development auth")
	}
	v := &Verifier{
		http:       &http.Client{Timeout: 4 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		emailCache: make(map[[32]byte]cachedEmail),
	}
	if cfg.DevAuth {
		if cfg.EmailOTP {
			return nil, errors.New("development auth cannot use Cognito OTP")
		}
		v.cfg = cfg
		return v, nil
	}
	region, poolID, ok := strings.Cut(cfg.UserPoolID, "_")
	if cfg.Region == "" {
		cfg.Region = region
	}
	if !ok || !regionPattern.MatchString(region) || region != cfg.Region || !poolPattern.MatchString(poolID) || strings.TrimSpace(cfg.ClientID) == "" {
		return nil, errors.New("invalid Cognito region, pool, or client configuration")
	}
	v.issuer = "https://cognito-idp." + region + ".amazonaws.com/" + cfg.UserPoolID
	if cfg.Domain != "" {
		if !strings.Contains(cfg.Domain, "://") {
			cfg.Domain = "https://" + cfg.Domain
		}
		u, err := url.Parse(cfg.Domain)
		if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Port() != "" || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
			return nil, errors.New("COGNITO_DOMAIN must be an HTTPS origin")
		}
		cfg.Domain = "https://" + u.Host
	}
	if cfg.EmailOTP {
		if len(cfg.AESKey) != 32 {
			return nil, errors.New("email OTP requires a 32-byte AES_KEY")
		}
		v.otp = newOTPProvider(cfg.Region, v.http)
	}
	v.cfg = cfg
	return v, nil
}

// Apply before public endpoints too. There must be exactly one header.
func (v *Verifier) CheckOrigin(r *http.Request) error {
	if v == nil || r == nil {
		return ErrOrigin
	}
	if v.cfg.OriginVerify == "" && !v.cfg.Lambda {
		return nil
	}
	h := r.Header.Values("X-Origin-Verify")
	if len(h) != 1 || h[0] == "" || subtle.ConstantTimeCompare([]byte(h[0]), []byte(v.cfg.OriginVerify)) != 1 {
		return ErrOrigin
	}
	return nil
}

func (v *Verifier) Verify(r *http.Request) (Identity, error) {
	if err := v.CheckOrigin(r); err != nil {
		return Identity{}, err
	}
	h := r.Header.Values("Authorization")
	if len(h) != 1 || len(h[0]) > 16384 {
		return Identity{}, ErrUnauthorized
	}
	scheme, token, ok := strings.Cut(h[0], " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") || token == "" || strings.ContainsAny(token, " \t\r\n,") {
		return Identity{}, ErrUnauthorized
	}
	if v.cfg.DevAuth && !v.cfg.Lambda {
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil || !net.ParseIP(host).IsLoopback() || token != "dev" {
			return Identity{}, ErrUnauthorized
		}
		return Identity{UserID: "dev", Email: "dev@example.com"}, nil
	}
	if v.issuer == "" || v.cfg.ClientID == "" {
		return Identity{}, ErrUnauthorized
	}
	var c accessClaims
	parsed, err := jwt.ParseWithClaims(token, &c, func(t *jwt.Token) (any, error) {
		kid, ok := t.Header["kid"].(string)
		if !ok || kid == "" || len(kid) > 256 {
			return nil, ErrUnauthorized
		}
		return v.key(r.Context(), kid)
	}, jwt.WithValidMethods([]string{"RS256"}), jwt.WithStrictDecoding(), jwt.WithExpirationRequired(), jwt.WithIssuedAt(), jwt.WithIssuer(v.issuer))
	if err != nil || !parsed.Valid || c.TokenUse != "access" || c.ClientID != v.cfg.ClientID || !subjectPattern.MatchString(c.Subject) {
		return Identity{}, ErrUnauthorized
	}
	// The provisioned app client enables token revocation. Do not create
	// production device sessions unbound to their refresh-token family.
	if v.cfg.Lambda && !subjectPattern.MatchString(c.OriginJTI) {
		return Identity{}, ErrUnauthorized
	}
	email := v.verifiedEmail(r, token, c)
	if email == "" {
		return Identity{}, ErrUnauthorized
	}
	if !AllowedEmail(email, v.cfg.AllowedEmails) {
		return Identity{}, ErrNotAllowed
	}
	return Identity{UserID: c.Subject, Email: email, TokenFamily: c.OriginJTI}, nil
}

type emailClaims struct {
	Email    string `json:"email"`
	Verified any    `json:"email_verified"`
}

func (c emailClaims) address() string {
	// Cognito userInfo may serialize this boolean as the string "true".
	if c.Verified != true && c.Verified != "true" {
		return ""
	}
	return normalizedAddress(c.Email)
}

type accessClaims struct {
	jwt.RegisteredClaims
	emailClaims
	TokenUse  string `json:"token_use"`
	ClientID  string `json:"client_id"`
	Scope     string `json:"scope"`
	OriginJTI string `json:"origin_jti"`
}

func (v *Verifier) verifiedEmail(r *http.Request, token string, c accessClaims) string {
	if c.Email != "" {
		return c.address()
	}
	// Standard access tokens lack email. Only consult Cognito after checking
	// signature and scope; the userInfo sub must match the verified bearer.
	digest := sha256.Sum256([]byte(token))
	v.emailMu.Lock()
	entry := v.emailCache[digest]
	v.emailMu.Unlock()
	if time.Now().Before(entry.until) {
		return entry.email
	}
	var email string
	for _, scope := range strings.Fields(c.Scope) {
		if scope == "openid" && v.cfg.Domain != "" {
			var info struct {
				emailClaims
				Subject string `json:"sub"`
			}
			if v.getJSON(r.Context(), v.cfg.Domain+"/oauth2/userInfo", token, &info) != nil || info.Subject != c.Subject {
				return ""
			}
			email = info.address()
			break
		}
		if scope == "aws.cognito.signin.user.admin" && v.otp != nil {
			email = v.otp.userEmail(r.Context(), token, c.Subject)
			break
		}
	}
	if email == "" {
		return ""
	}
	v.emailMu.Lock()
	defer v.emailMu.Unlock()
	if len(v.emailCache) >= 256 {
		clear(v.emailCache)
	}
	v.emailCache[digest] = cachedEmail{email: email, until: time.Now().Add(5 * time.Minute)}
	return email
}
