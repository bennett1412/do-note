package auth

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

const testUserID = "123e4567-e89b-12d3-a456-426614174000"

func signHS256(t *testing.T, secret string, claims map[string]any) string {
	t.Helper()
	hdr, _ := json.Marshal(map[string]string{"alg": "HS256", "typ": "JWT"})
	body, _ := json.Marshal(claims)
	input := base64.RawURLEncoding.EncodeToString(hdr) + "." + base64.RawURLEncoding.EncodeToString(body)
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(input))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return input + "." + sig
}

func signES256(t *testing.T, key *ecdsa.PrivateKey, kid string, claims map[string]any) string {
	t.Helper()
	hdr, _ := json.Marshal(map[string]string{"alg": "ES256", "kid": kid, "typ": "JWT"})
	body, _ := json.Marshal(claims)
	input := base64.RawURLEncoding.EncodeToString(hdr) + "." + base64.RawURLEncoding.EncodeToString(body)
	digest := sha256.Sum256([]byte(input))
	r, s, err := ecdsa.Sign(rand.Reader, key, digest[:])
	if err != nil {
		t.Fatalf("ecdsa sign: %v", err)
	}
	sig := make([]byte, 64)
	rBytes := r.Bytes()
	sBytes := s.Bytes()
	copy(sig[32-len(rBytes):32], rBytes)
	copy(sig[64-len(sBytes):64], sBytes)
	return input + "." + base64.RawURLEncoding.EncodeToString(sig)
}

func TestMiddlewareHS256(t *testing.T) {
	secret := "super-secret-supabase-jwt-key"
	v := NewVerifier("https://example.supabase.co", secret)

	var gotUser string
	protected := Middleware(v)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotUser = UserIDFromContext(r.Context())
		w.WriteHeader(http.StatusOK)
	}))

	validToken := signHS256(t, secret, map[string]any{
		"sub": testUserID,
		"iss": "https://example.supabase.co/auth/v1",
		"exp": time.Now().Add(time.Hour).Unix(),
	})

	req := httptest.NewRequest(http.MethodGet, "/api/notes", nil)
	req.Header.Set("Authorization", "Bearer "+validToken)
	rec := httptest.NewRecorder()
	protected.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if gotUser != testUserID {
		t.Fatalf("expected user %q, got %q", testUserID, gotUser)
	}

	// Tampered signature must fail
	reqBad := httptest.NewRequest(http.MethodGet, "/api/notes", nil)
	reqBad.Header.Set("Authorization", "Bearer "+validToken+"tamper")
	recBad := httptest.NewRecorder()
	protected.ServeHTTP(recBad, reqBad)
	if recBad.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on tampered token, got %d", recBad.Code)
	}

	// Expired token must fail
	expired := signHS256(t, secret, map[string]any{
		"sub": testUserID,
		"iss": "https://example.supabase.co/auth/v1",
		"exp": time.Now().Add(-2 * time.Minute).Unix(),
	})
	reqExp := httptest.NewRequest(http.MethodGet, "/api/notes", nil)
	reqExp.Header.Set("Authorization", "Bearer "+expired)
	recExp := httptest.NewRecorder()
	protected.ServeHTTP(recExp, reqExp)
	if recExp.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on expired token, got %d", recExp.Code)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func TestMiddlewareES256JWKS(t *testing.T) {
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate key: %v", err)
	}

	xBytes := make([]byte, 32)
	yBytes := make([]byte, 32)
	priv.PublicKey.X.FillBytes(xBytes)
	priv.PublicKey.Y.FillBytes(yBytes)

	jwksHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/auth/v1/.well-known/jwks.json" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"keys": []map[string]string{{
				"kid": "key-1",
				"kty": "EC",
				"alg": "ES256",
				"crv": "P-256",
				"x":   base64.RawURLEncoding.EncodeToString(xBytes),
				"y":   base64.RawURLEncoding.EncodeToString(yBytes),
			}},
		})
	})

	const fakeSupaURL = "https://project.supabase.co"
	v := NewVerifier(fakeSupaURL, "")
	v.httpClient = &http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			rec := httptest.NewRecorder()
			jwksHandler.ServeHTTP(rec, req)
			return rec.Result(), nil
		}),
	}

	token := signES256(t, priv, "key-1", map[string]any{
		"sub": testUserID,
		"iss": fakeSupaURL + "/auth/v1",
		"exp": time.Now().Add(time.Hour).Unix(),
	})

	if _, err := v.Verify(httptest.NewRequest(http.MethodGet, "/", nil).Context(), token); err != nil {
		t.Fatalf("Verify ES256 error: %v", err)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/notes", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()

	Middleware(v)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})).ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for ES256 JWKS token, got %d: %s", rec.Code, rec.Body.String())
	}
}

func TestCORSAndRateLimit(t *testing.T) {
	corsMw := CORS([]string{"https://do-note.vercel.app"})
	h := corsMw(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	// Allowed preflight
	reqOK := httptest.NewRequest(http.MethodOptions, "/api/notes", nil)
	reqOK.Header.Set("Origin", "https://do-note.vercel.app")
	recOK := httptest.NewRecorder()
	h.ServeHTTP(recOK, reqOK)
	if recOK.Code != http.StatusNoContent || recOK.Header().Get("Access-Control-Allow-Origin") != "https://do-note.vercel.app" {
		t.Fatalf("unexpected allowed CORS response: %d, origin=%q", recOK.Code, recOK.Header().Get("Access-Control-Allow-Origin"))
	}

	// Disallowed preflight
	reqDeny := httptest.NewRequest(http.MethodOptions, "/api/notes", nil)
	reqDeny.Header.Set("Origin", "https://evil.example.com")
	recDeny := httptest.NewRecorder()
	h.ServeHTTP(recDeny, reqDeny)
	if recDeny.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for disallowed origin preflight, got %d", recDeny.Code)
	}

	// Rate limiter
	rl := NewRateLimiter(1, 2)
	rlHandler := rl.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	for i := 0; i < 2; i++ {
		rec := httptest.NewRecorder()
		rlHandler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/notes", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("request %d should pass burst, got %d", i, rec.Code)
		}
	}
	recLimited := httptest.NewRecorder()
	rlHandler.ServeHTTP(recLimited, httptest.NewRequest(http.MethodGet, "/api/notes", nil))
	if recLimited.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 after burst exhausted, got %d", recLimited.Code)
	}
}
