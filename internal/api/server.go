package api

import (
	"io/fs"
	"log/slog"
	"strings"
	"time"

	"github.com/redasalmi/simply-invoice/internal/webembed"
)

const defaultMaxBodyBytes = 2 << 20 // 2 MiB

type Config struct {
	Logger         *slog.Logger
	Version        string
	AllowedHosts   []string
	AllowedOrigins []string
	StaticFS       fs.FS
	MaxBodyBytes   int64
}

type Server struct {
	logger         *slog.Logger
	version        string
	startedAt      time.Time
	allowedHosts   map[string]struct{}
	allowedOrigins map[string]struct{}
	staticFS       fs.FS
	maxBodyBytes   int64
}

func New(cfg Config) *Server {
	logger := cfg.Logger
	if logger == nil {
		logger = slog.Default()
	}

	version := cfg.Version
	if version == "" {
		version = "dev"
	}

	staticFS := cfg.StaticFS
	if staticFS == nil {
		staticFS = webembed.Dist()
	}

	maxBody := cfg.MaxBodyBytes
	if maxBody <= 0 {
		maxBody = defaultMaxBodyBytes
	}

	hosts := make(map[string]struct{}, len(cfg.AllowedHosts))
	for _, h := range cfg.AllowedHosts {
		if trimmed := strings.ToLower(strings.TrimSpace(h)); trimmed != "" {
			hosts[trimmed] = struct{}{}
		}
	}

	origins := make(map[string]struct{}, len(cfg.AllowedOrigins))
	for _, o := range cfg.AllowedOrigins {
		if trimmed := strings.ToLower(strings.TrimRight(strings.TrimSpace(o), "/")); trimmed != "" {
			origins[trimmed] = struct{}{}
		}
	}

	return &Server{
		logger:         logger,
		version:        version,
		startedAt:      time.Now(),
		allowedHosts:   hosts,
		allowedOrigins: origins,
		staticFS:       staticFS,
		maxBodyBytes:   maxBody,
	}
}
