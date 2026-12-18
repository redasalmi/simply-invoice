package api

import (
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
)

const missingFrontendHTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Simply Invoice — Frontend Not Built</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 40rem; margin: 4rem auto; padding: 0 1.5rem; line-height: 1.6; }
    code { background: #f1f5f9; padding: 0.15rem 0.35rem; border-radius: 4px; }
  </style>
</head>
<body>
  <h1>Frontend assets are not built yet</h1>
  <p>Run <code>make build</code> to embed the SolidJS v2 app into this binary, or start Vite dev mode with <code>make dev-web</code> and open <code>http://127.0.0.1:5173</code>.</p>
</body>
</html>
`

func (s *Server) handleSPA(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		s.handleMethodNotAllowed(w, r)
		return
	}

	cleaned := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
	if cleaned != "" && cleaned != "." {
		if isHiddenPath(cleaned) {
			http.NotFound(w, r)
			return
		}
		if info, err := fs.Stat(s.staticFS, cleaned); err == nil && !info.IsDir() {
			s.serveEmbeddedFile(w, r, cleaned)
			return
		}
		if cleaned == "assets" || strings.HasPrefix(cleaned, "assets/") {
			http.NotFound(w, r)
			return
		}
	}

	if _, err := fs.Stat(s.staticFS, "index.html"); err != nil {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Length", strconv.Itoa(len(missingFrontendHTML)))
		w.WriteHeader(http.StatusServiceUnavailable)
		if r.Method == http.MethodGet {
			_, _ = io.WriteString(w, missingFrontendHTML)
		}
		return
	}

	s.serveEmbeddedFile(w, r, "index.html")
}

func isHiddenPath(cleaned string) bool {
	for _, seg := range strings.Split(cleaned, "/") {
		if strings.HasPrefix(seg, ".") {
			return true
		}
	}
	return false
}

func (s *Server) serveEmbeddedFile(w http.ResponseWriter, r *http.Request, name string) {
	data, err := fs.ReadFile(s.staticFS, name)
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "internal_error", "failed to read static asset", nil)
		return
	}

	if ct := mime.TypeByExtension(path.Ext(name)); ct != "" {
		w.Header().Set("Content-Type", ct)
	}

	if strings.HasPrefix(name, "assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}

	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.WriteHeader(http.StatusOK)
	if r.Method == http.MethodGet {
		_, _ = w.Write(data)
	}
}
