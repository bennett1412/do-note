package auth

import (
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hmac"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"strings"
	"sync"
	"time"
)

// userIDKey is an unexported empty struct used as a context key so no other
// package can collide with or overwrite the authenticated user ID.
type userIDKey struct{}

func WithUserID(ctx context.Context, userID string) context.Context {
	return context.WithValue(ctx, userIDKey{}, userID)
}

func UserIDFromContext(ctx context.Context) string {
	id, _ := ctx.Value(userIDKey{}).(string)
	return id
}

type jwtHeader struct {
	Alg string `json:"alg"`
	Kid string `json:"kid"`
	Typ string `json:"typ"`
}

type Claims struct {
	Subject   string `json:"sub"`
	Issuer    string `json:"iss"`
	Role      string `json:"role"`
	ExpiresAt int64  `json:"exp"`
	NotBefore int64  `json:"nbf"`
}

type jwksResponse struct {
	Keys []jwkKey `json:"keys"`
}

type jwkKey struct {
	Kid string `json:"kid"`
	Kty string `json:"kty"`
	Alg string `json:"alg"`
	Crv string `json:"crv"`
	X   string `json:"x"`
	Y   string `json:"y"`
	N   string `json:"n"`
	E   string `json:"e"`
}

// Verifier validates Supabase JWTs using either HS256 (SUPABASE_JWT_SECRET)
// or asymmetric ES256/RS256 public keys fetched from Supabase's JWKS endpoint.
type Verifier struct {
	jwtSecret   []byte
	supabaseURL string
	expectedIss string
	httpClient  *http.Client

	mu          sync.RWMutex
	publicKeys  map[string]any
	lastFetched time.Time
}

func NewVerifier(supabaseURL, jwtSecret string) *Verifier {
	cleanURL := strings.TrimRight(strings.TrimSpace(supabaseURL), "/")
	var iss string
	if cleanURL != "" {
		iss = cleanURL + "/auth/v1"
	}
	return &Verifier{
		jwtSecret:   []byte(jwtSecret),
		supabaseURL: cleanURL,
		expectedIss: iss,
		httpClient:  &http.Client{Timeout: 5 * time.Second},
		publicKeys:  make(map[string]any),
	}
}

func (v *Verifier) Verify(ctx context.Context, token string) (*Claims, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return nil, errors.New("malformed token")
	}

	headerBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return nil, fmt.Errorf("decode header: %w", err)
	}
	var hdr jwtHeader
	if err := json.Unmarshal(headerBytes, &hdr); err != nil {
		return nil, fmt.Errorf("unmarshal header: %w", err)
	}

	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, fmt.Errorf("decode payload: %w", err)
	}
	var claims Claims
	if err := json.Unmarshal(payloadBytes, &claims); err != nil {
		return nil, fmt.Errorf("unmarshal claims: %w", err)
	}

	sigBytes, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return nil, fmt.Errorf("decode signature: %w", err)
	}

	signingInput := []byte(parts[0] + "." + parts[1])

	switch hdr.Alg {
	case "HS256":
		if len(v.jwtSecret) == 0 {
			return nil, errors.New("HS256 is not enabled")
		}
		mac := hmac.New(sha256.New, v.jwtSecret)
		mac.Write(signingInput)
		if !hmac.Equal(sigBytes, mac.Sum(nil)) {
			return nil, errors.New("invalid HS256 signature")
		}
	case "ES256":
		key, err := v.getPublicKey(ctx, hdr.Kid)
		if err != nil {
			return nil, err
		}
		ecKey, ok := key.(*ecdsa.PublicKey)
		if !ok {
			return nil, errors.New("key type mismatch for ES256")
		}
		// JWT ES256 signatures are 64 bytes: R (32 bytes) || S (32 bytes).
		if len(sigBytes) != 64 {
			return nil, errors.New("invalid ES256 signature length")
		}
		digest := sha256.Sum256(signingInput)
		r := new(big.Int).SetBytes(sigBytes[:32])
		s := new(big.Int).SetBytes(sigBytes[32:])
		if !ecdsa.Verify(ecKey, digest[:], r, s) {
			return nil, errors.New("invalid ES256 signature")
		}
	case "RS256":
		key, err := v.getPublicKey(ctx, hdr.Kid)
		if err != nil {
			return nil, err
		}
		rsaKey, ok := key.(*rsa.PublicKey)
		if !ok {
			return nil, errors.New("key type mismatch for RS256")
		}
		digest := sha256.Sum256(signingInput)
		if err := rsa.VerifyPKCS1v15(rsaKey, crypto.SHA256, digest[:], sigBytes); err != nil {
			return nil, errors.New("invalid RS256 signature")
		}
	default:
		return nil, fmt.Errorf("unsupported signing algorithm: %s", hdr.Alg)
	}

	now := time.Now().Unix()
	const leeway = 30
	if claims.ExpiresAt == 0 || now > claims.ExpiresAt+leeway {
		return nil, errors.New("token expired")
	}
	if claims.NotBefore > 0 && now+leeway < claims.NotBefore {
		return nil, errors.New("token not valid yet")
	}
	if v.expectedIss != "" && claims.Issuer != v.expectedIss {
		return nil, errors.New("unexpected token issuer")
	}
	if !isUUID(claims.Subject) {
		return nil, errors.New("invalid subject UUID")
	}

	return &claims, nil
}

func (v *Verifier) getPublicKey(ctx context.Context, kid string) (any, error) {
	if v.supabaseURL == "" {
		return nil, errors.New("SUPABASE_URL not configured for JWKS verification")
	}
	if kid == "" {
		return nil, errors.New("missing kid in JWT header")
	}

	v.mu.RLock()
	key, ok := v.publicKeys[kid]
	fresh := time.Since(v.lastFetched) < 15*time.Minute
	recentlyFetched := time.Since(v.lastFetched) < time.Minute
	v.mu.RUnlock()

	if ok && fresh {
		return key, nil
	}
	// Cooldown prevents attacker-supplied unknown kids from hammering Supabase JWKS.
	if !ok && recentlyFetched {
		return nil, errors.New("unknown signing key")
	}

	if err := v.refreshJWKS(ctx); err != nil {
		if ok {
			return key, nil // fall back to cached key on transient network blip
		}
		return nil, err
	}

	v.mu.RLock()
	key, ok = v.publicKeys[kid]
	v.mu.RUnlock()
	if !ok {
		return nil, errors.New("signing key not found in JWKS")
	}
	return key, nil
}

func (v *Verifier) refreshJWKS(ctx context.Context) error {
	v.mu.Lock()
	defer v.mu.Unlock()

	if time.Since(v.lastFetched) < 30*time.Second && len(v.publicKeys) > 0 {
		return nil
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.supabaseURL+"/auth/v1/.well-known/jwks.json", nil)
	if err != nil {
		return fmt.Errorf("build jwks request: %w", err)
	}
	resp, err := v.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("fetch jwks: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("jwks endpoint returned status %d", resp.StatusCode)
	}

	var jwks jwksResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64*1024)).Decode(&jwks); err != nil {
		return fmt.Errorf("decode jwks: %w", err)
	}

	parsed := make(map[string]any, len(jwks.Keys))
	for _, k := range jwks.Keys {
		if k.Kid == "" {
			continue
		}
		switch k.Kty {
		case "EC":
			if k.Crv != "P-256" {
				continue
			}
			xb, err1 := base64.RawURLEncoding.DecodeString(k.X)
			yb, err2 := base64.RawURLEncoding.DecodeString(k.Y)
			if err1 != nil || err2 != nil {
				continue
			}
			pub := &ecdsa.PublicKey{
				Curve: elliptic.P256(),
				X:     new(big.Int).SetBytes(xb),
				Y:     new(big.Int).SetBytes(yb),
			}
			if pub.Curve.IsOnCurve(pub.X, pub.Y) {
				parsed[k.Kid] = pub
			}
		case "RSA":
			nb, err1 := base64.RawURLEncoding.DecodeString(k.N)
			eb, err2 := base64.RawURLEncoding.DecodeString(k.E)
			if err1 != nil || err2 != nil || len(eb) == 0 {
				continue
			}
			eInt := new(big.Int).SetBytes(eb)
			if !eInt.IsInt64() {
				continue
			}
			parsed[k.Kid] = &rsa.PublicKey{
				N: new(big.Int).SetBytes(nb),
				E: int(eInt.Int64()),
			}
		}
	}

	v.publicKeys = parsed
	v.lastFetched = time.Now()
	return nil
}

// Middleware validates the Bearer JWT and injects the authenticated user ID into context.
func Middleware(verifier *Verifier) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			token := extractBearer(r)
			if token == "" {
				writeJSONError(w, http.StatusUnauthorized, "missing authorization header")
				return
			}

			claims, err := verifier.Verify(r.Context(), token)
			if err != nil {
				writeJSONError(w, http.StatusUnauthorized, "invalid or expired token")
				return
			}

			ctx := WithUserID(r.Context(), claims.Subject)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// CORS enforces an explicit origin allowlist (never "*") and handles OPTIONS preflights.
func CORS(allowedOrigins []string) func(http.Handler) http.Handler {
	allowSet := make(map[string]struct{}, len(allowedOrigins))
	for _, o := range allowedOrigins {
		allowSet[strings.TrimRight(o, "/")] = struct{}{}
	}

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Add("Vary", "Origin")
			origin := strings.TrimRight(r.Header.Get("Origin"), "/")

			if origin != "" {
				if _, ok := allowSet[origin]; ok {
					w.Header().Set("Access-Control-Allow-Origin", origin)
					w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
					w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
					w.Header().Set("Access-Control-Max-Age", "86400")
				} else if r.Method == http.MethodOptions {
					w.WriteHeader(http.StatusForbidden)
					return
				}
			}

			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}

// SecurityHeaders adds baseline defensive HTTP headers to every API response.
func SecurityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func extractBearer(r *http.Request) string {
	hdr := r.Header.Get("Authorization")
	if hdr == "" {
		return ""
	}
	parts := strings.SplitN(hdr, " ", 2)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "bearer") {
		return ""
	}
	return strings.TrimSpace(parts[1])
}

func isUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i, c := range s {
		switch i {
		case 8, 13, 18, 23:
			if c != '-' {
				return false
			}
		default:
			if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
				return false
			}
		}
	}
	return true
}

func writeJSONError(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}
