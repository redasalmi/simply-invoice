package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/redasalmi/simply-invoice/internal/api"
)

const defaultAddr = "127.0.0.1:8080"

var version = "dev"

func main() {
	logger := slog.New(slog.NewTextHandler(os.Stdout, nil))

	var (
		addr      string
		dbPath    string
		noOpen    bool
		devOrigin string
	)

	flag.StringVar(&addr, "addr", defaultAddr, "HTTP listen address")
	flag.StringVar(&dbPath, "db", "", "Path to local SQLite database file (wired in Phase 1)")
	flag.BoolVar(&noOpen, "no-open", false, "Do not automatically open the browser on startup")
	flag.StringVar(&devOrigin, "dev-origin", "", "Additional allowed Origin for frontend dev server")
	flag.Parse()

	explicitAddr := false
	flag.Visit(func(f *flag.Flag) {
		if f.Name == "addr" {
			explicitAddr = true
		}
	})

	ln, err := listenWithFallback(addr, explicitAddr, logger)
	if err != nil {
		logger.Error("failed to bind listener", "addr", addr, "err", err)
		os.Exit(1)
	}

	boundAddr := ln.Addr().String()
	appURL, allowedHosts, allowedOrigins, err := buildServerNetworkConfig(boundAddr, devOrigin)
	if err != nil {
		logger.Error("failed to parse bound address", "addr", boundAddr, "err", err)
		os.Exit(1)
	}

	srv := api.New(api.Config{
		Logger:         logger,
		Version:        version,
		AllowedHosts:   allowedHosts,
		AllowedOrigins: allowedOrigins,
	})

	httpServer := &http.Server{
		Handler:           srv.Routes(),
		ReadHeaderTimeout: 5 * time.Second,
	}

	logger.Info("simply-invoice listening", "url", appURL, "version", version, "db", dbPath)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		if serveErr := httpServer.Serve(ln); serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
			errCh <- serveErr
		}
		close(errCh)
	}()

	if !noOpen {
		go func() {
			if openErr := openBrowser(appURL); openErr != nil {
				logger.Warn("could not open browser automatically", "url", appURL, "err", openErr)
			}
		}()
	}

	select {
	case <-ctx.Done():
		logger.Info("shutting down server")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(shutdownCtx); err != nil {
			logger.Error("graceful shutdown failed", "err", err)
			os.Exit(1)
		}
	case err := <-errCh:
		if err != nil {
			logger.Error("server error", "err", err)
			os.Exit(1)
		}
	}
}

func buildServerNetworkConfig(boundAddr, devOrigin string) (appURL string, allowedHosts, allowedOrigins []string, err error) {
	host, port, err := net.SplitHostPort(boundAddr)
	if err != nil {
		return "", nil, nil, err
	}

	displayHost := host
	switch host {
	case "", "0.0.0.0":
		displayHost = "127.0.0.1"
	case "::":
		displayHost = "::1"
	}

	displayHostPort := net.JoinHostPort(displayHost, port)
	appURL = fmt.Sprintf("http://%s", displayHostPort)

	allowedHosts = []string{
		displayHostPort,
		boundAddr,
		net.JoinHostPort("127.0.0.1", port),
		net.JoinHostPort("localhost", port),
		net.JoinHostPort("::1", port),
	}
	allowedOrigins = []string{
		appURL,
		"http://" + boundAddr,
		"http://" + net.JoinHostPort("127.0.0.1", port),
		"http://" + net.JoinHostPort("localhost", port),
		"http://" + net.JoinHostPort("::1", port),
	}
	if devOrigin != "" {
		allowedOrigins = append(allowedOrigins, devOrigin)
	}

	return appURL, allowedHosts, allowedOrigins, nil
}

func listenWithFallback(addr string, explicit bool, logger *slog.Logger) (net.Listener, error) {
	ln, err := net.Listen("tcp", addr)
	if err == nil || explicit {
		return ln, err
	}

	host, _, splitErr := net.SplitHostPort(addr)
	if splitErr != nil || host == "" {
		host = "127.0.0.1"
	}

	logger.Warn("default address busy, falling back to free port", "addr", addr, "err", err)
	return net.Listen("tcp", net.JoinHostPort(host, "0"))
}

func openBrowser(url string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", url)
	case "windows":
		cmd = exec.Command("cmd", "/c", "start", "", strings.ReplaceAll(url, "&", "^&"))
	default:
		cmd = exec.Command("xdg-open", url)
	}
	return cmd.Start()
}
