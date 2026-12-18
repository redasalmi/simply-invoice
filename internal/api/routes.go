package api

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

func (s *Server) Routes() http.Handler {
	r := chi.NewRouter()
	r.Use(s.logRequests)
	r.Use(middleware.Recoverer)
	r.Use(s.localhostGuard)

	r.NotFound(s.handleAPINotFound)
	r.MethodNotAllowed(s.handleMethodNotAllowed)

	r.Route("/api/v1", func(r chi.Router) {
		r.Get("/health", s.handleHealth)
		r.HandleFunc("/*", s.handleAPINotFound)
	})
	r.HandleFunc("/api", s.handleAPINotFound)
	r.HandleFunc("/api/*", s.handleAPINotFound)

	r.Get("/*", s.handleSPA)
	r.Head("/*", s.handleSPA)

	return r
}
