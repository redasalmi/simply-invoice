package api

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

func (s *Server) Routes() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.CleanPath)
	r.Use(s.logRequests)
	r.Use(middleware.Recoverer)
	r.Use(s.localhostGuard)

	r.NotFound(s.handleAPINotFound)
	r.MethodNotAllowed(s.handleMethodNotAllowed)

	r.Route("/api", func(r chi.Router) {
		r.NotFound(s.handleAPINotFound)
		r.MethodNotAllowed(s.handleMethodNotAllowed)

		r.Route("/v1", func(r chi.Router) {
			r.NotFound(s.handleAPINotFound)
			r.MethodNotAllowed(s.handleMethodNotAllowed)

			r.Get("/health", s.handleHealth)
		})
	})

	r.Get("/*", s.handleSPA)
	r.Head("/*", s.handleSPA)

	return r
}
