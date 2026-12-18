package api

import (
	"net/http"
	"strings"
	"time"
)

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (rec *statusRecorder) WriteHeader(code int) {
	rec.status = code
	rec.ResponseWriter.WriteHeader(code)
}

func (s *Server) logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}

		start := time.Now()
		next.ServeHTTP(rec, r)
		duration := time.Since(start)

		s.logger.Info("request", "method", r.Method, "path", r.URL.Path, "status", rec.status, "duration", duration)
	})
}

func (s *Server) localhostGuard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if len(s.allowedHosts) > 0 {
			host := strings.ToLower(strings.TrimSpace(r.Host))
			if _, ok := s.allowedHosts[host]; !ok {
				s.writeError(w, http.StatusForbidden, "forbidden_host", "request host is not allowed", nil)
				return
			}
		}

		if isMutatingMethod(r.Method) && len(s.allowedOrigins) > 0 {
			origin := strings.ToLower(strings.TrimRight(strings.TrimSpace(r.Header.Get("Origin")), "/"))
			secFetchSite := strings.ToLower(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site")))

			if origin != "" {
				if _, ok := s.allowedOrigins[origin]; !ok {
					s.writeError(w, http.StatusForbidden, "forbidden_origin", "request origin is not allowed", nil)
					return
				}
			} else if secFetchSite != "" && secFetchSite != "same-origin" && secFetchSite != "none" {
				s.writeError(w, http.StatusForbidden, "forbidden_origin", "cross-site request is not allowed", nil)
				return
			}
		}

		if r.Body != nil {
			r.Body = http.MaxBytesReader(w, r.Body, s.maxBodyBytes)
		}

		next.ServeHTTP(w, r)
	})
}

func isMutatingMethod(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}
