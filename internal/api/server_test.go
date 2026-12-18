package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func newTestServer(t *testing.T, staticFS fstest.MapFS) *Server {
	t.Helper()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	return New(Config{
		Logger:         logger,
		Version:        "0.0.1-test",
		AllowedHosts:   []string{"127.0.0.1:8080", "localhost:8080"},
		AllowedOrigins: []string{"http://127.0.0.1:8080", "http://localhost:8080", "http://127.0.0.1:5173"},
		StaticFS:       staticFS,
	})
}

func TestHealthEndpoint(t *testing.T) {
	srv := newTestServer(t, fstest.MapFS{})
	req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:8080/api/v1/health", nil)
	rec := httptest.NewRecorder()

	srv.Routes().ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	var body healthResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode health json: %v", err)
	}
	if body.Status != "ok" || body.App != "simply-invoice" || body.Version != "0.0.1-test" {
		t.Fatalf("unexpected health body: %+v", body)
	}
}

func TestAPIUnknownRouteReturnsJSON404(t *testing.T) {
	srv := newTestServer(t, fstest.MapFS{
		"index.html": {Data: []byte("<html>spa</html>")},
	})
	req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:8080/api/v1/does-not-exist", nil)
	rec := httptest.NewRecorder()

	srv.Routes().ServeHTTP(rec, req)

	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", rec.Code)
	}
	var env ErrorEnvelope
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("decode error json: %v", err)
	}
	if env.Error.Code != "not_found" {
		t.Fatalf("expected not_found code, got %q", env.Error.Code)
	}
}

func TestLocalhostGuardBlocksForeignHostAndOrigin(t *testing.T) {
	srv := newTestServer(t, fstest.MapFS{})

	t.Run("rejects foreign host", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "http://evil.example/api/v1/health", nil)
		rec := httptest.NewRecorder()
		srv.Routes().ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("expected 403, got %d", rec.Code)
		}
	})

	t.Run("rejects cross-site mutating origin", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:8080/api/v1/health", strings.NewReader("{}"))
		req.Header.Set("Origin", "https://evil.example")
		rec := httptest.NewRecorder()
		srv.Routes().ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("expected 403, got %d", rec.Code)
		}
	})

	t.Run("allows configured dev origin", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:8080/api/v1/health", strings.NewReader("{}"))
		req.Header.Set("Origin", "http://127.0.0.1:5173")
		rec := httptest.NewRecorder()
		srv.Routes().ServeHTTP(rec, req)
		if rec.Code == http.StatusForbidden {
			t.Fatalf("expected dev origin not to be forbidden, got 403: %s", rec.Body.String())
		}
	})
}

func TestSPAServingAndFallback(t *testing.T) {
	t.Run("serves static assets and falls back to index.html", func(t *testing.T) {
		srv := newTestServer(t, fstest.MapFS{
			"index.html":        {Data: []byte("<!doctype html><html><body>app</body></html>")},
			"assets/app-123.js": {Data: []byte("console.log('ok');")},
		})

		assetReq := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:8080/assets/app-123.js", nil)
		assetRec := httptest.NewRecorder()
		srv.Routes().ServeHTTP(assetRec, assetReq)
		if assetRec.Code != http.StatusOK {
			t.Fatalf("expected 200 for asset, got %d", assetRec.Code)
		}
		if cc := assetRec.Header().Get("Cache-Control"); !strings.Contains(cc, "immutable") {
			t.Fatalf("expected immutable cache-control for asset, got %q", cc)
		}

		routeReq := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:8080/invoices/abc", nil)
		routeRec := httptest.NewRecorder()
		srv.Routes().ServeHTTP(routeRec, routeReq)
		if routeRec.Code != http.StatusOK {
			t.Fatalf("expected 200 for SPA fallback, got %d", routeRec.Code)
		}
		if !strings.Contains(routeRec.Body.String(), "<body>app</body>") {
			t.Fatalf("expected index.html body, got %q", routeRec.Body.String())
		}
		if cc := routeRec.Header().Get("Cache-Control"); cc != "no-cache" {
			t.Fatalf("expected no-cache for index.html, got %q", cc)
		}
	})

	t.Run("returns 503 hint when frontend not built", func(t *testing.T) {
		srv := newTestServer(t, fstest.MapFS{".gitkeep": {Data: nil}})
		req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:8080/", nil)
		rec := httptest.NewRecorder()
		srv.Routes().ServeHTTP(rec, req)
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("expected 503, got %d", rec.Code)
		}
	})

	t.Run("returns 405 for wrong method on registered API route", func(t *testing.T) {
		srv := newTestServer(t, fstest.MapFS{})
		req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:8080/api/v1/health", strings.NewReader("{}"))
		req.Header.Set("Origin", "http://127.0.0.1:8080")
		rec := httptest.NewRecorder()
		srv.Routes().ServeHTTP(rec, req)
		if rec.Code != http.StatusMethodNotAllowed {
			t.Fatalf("expected 405, got %d: %s", rec.Code, rec.Body.String())
		}
		var env ErrorEnvelope
		if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
			t.Fatalf("decode error json: %v", err)
		}
		if env.Error.Code != "method_not_allowed" {
			t.Fatalf("expected method_not_allowed code, got %q", env.Error.Code)
		}
	})

	t.Run("cleans duplicate slashes on API paths", func(t *testing.T) {
		srv := newTestServer(t, fstest.MapFS{
			"index.html": {Data: []byte("<html>spa</html>")},
		})
		req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:8080//api/v1/health", nil)
		rec := httptest.NewRecorder()
		srv.Routes().ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200 for //api/v1/health, got %d: %s", rec.Code, rec.Body.String())
		}
		if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") {
			t.Fatalf("expected json content-type, got %q", ct)
		}
	})

	t.Run("returns 404 for missing assets and dotfiles and sets Content-Length on HEAD", func(t *testing.T) {
		srv := newTestServer(t, fstest.MapFS{
			"index.html": {Data: []byte("<!doctype html><html><body>app</body></html>")},
			".gitkeep":   {Data: nil},
		})

		missingAsset := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:8080/assets/missing.js", nil)
		missingRec := httptest.NewRecorder()
		srv.Routes().ServeHTTP(missingRec, missingAsset)
		if missingRec.Code != http.StatusNotFound {
			t.Fatalf("expected 404 for missing asset, got %d", missingRec.Code)
		}

		gitkeepReq := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:8080/.gitkeep", nil)
		gitkeepRec := httptest.NewRecorder()
		srv.Routes().ServeHTTP(gitkeepRec, gitkeepReq)
		if gitkeepRec.Code != http.StatusNotFound {
			t.Fatalf("expected 404 for .gitkeep, got %d", gitkeepRec.Code)
		}

		headReq := httptest.NewRequest(http.MethodHead, "http://127.0.0.1:8080/", nil)
		headRec := httptest.NewRecorder()
		srv.Routes().ServeHTTP(headRec, headReq)
		if headRec.Code != http.StatusOK {
			t.Fatalf("expected 200 for HEAD /, got %d", headRec.Code)
		}
		if headRec.Header().Get("Content-Length") != "44" {
			t.Fatalf("expected Content-Length 44, got %q", headRec.Header().Get("Content-Length"))
		}
		if headRec.Body.Len() != 0 {
			t.Fatalf("expected empty HEAD body, got %d bytes", headRec.Body.Len())
		}
	})
}
