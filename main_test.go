package main

import (
	"slices"
	"testing"
)

func TestBuildServerNetworkConfig(t *testing.T) {
	tests := []struct {
		name           string
		boundAddr      string
		devOrigin      string
		wantURL        string
		wantHost       string
		wantOrigin     string
		wantExtraAllow string
	}{
		{
			name:       "ipv4 loopback",
			boundAddr:  "127.0.0.1:8080",
			wantURL:    "http://127.0.0.1:8080",
			wantHost:   "127.0.0.1:8080",
			wantOrigin: "http://127.0.0.1:8080",
		},
		{
			name:       "ipv6 loopback",
			boundAddr:  "[::1]:9090",
			wantURL:    "http://[::1]:9090",
			wantHost:   "[::1]:9090",
			wantOrigin: "http://[::1]:9090",
		},
		{
			name:       "custom loopback ipv4",
			boundAddr:  "127.0.0.2:8080",
			wantURL:    "http://127.0.0.2:8080",
			wantHost:   "127.0.0.2:8080",
			wantOrigin: "http://127.0.0.2:8080",
		},
		{
			name:       "ipv4 wildcard maps to 127.0.0.1",
			boundAddr:  "0.0.0.0:8080",
			wantURL:    "http://127.0.0.1:8080",
			wantHost:   "127.0.0.1:8080",
			wantOrigin: "http://127.0.0.1:8080",
		},
		{
			name:       "ipv6 wildcard maps to ::1",
			boundAddr:  "[::]:8080",
			wantURL:    "http://[::1]:8080",
			wantHost:   "[::1]:8080",
			wantOrigin: "http://[::1]:8080",
		},
		{
			name:           "includes dev origin",
			boundAddr:      "127.0.0.1:8080",
			devOrigin:      "http://127.0.0.1:5173",
			wantURL:        "http://127.0.0.1:8080",
			wantHost:       "127.0.0.1:8080",
			wantOrigin:     "http://127.0.0.1:8080",
			wantExtraAllow: "http://127.0.0.1:5173",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			appURL, hosts, origins, err := buildServerNetworkConfig(tc.boundAddr, tc.devOrigin)
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if appURL != tc.wantURL {
				t.Fatalf("appURL = %q, want %q", appURL, tc.wantURL)
			}
			if !slices.Contains(hosts, tc.wantHost) {
				t.Fatalf("allowedHosts %v missing %q", hosts, tc.wantHost)
			}
			if !slices.Contains(origins, tc.wantOrigin) {
				t.Fatalf("allowedOrigins %v missing %q", origins, tc.wantOrigin)
			}
			wantBoundOrigin := "http://" + tc.boundAddr
			if !slices.Contains(origins, wantBoundOrigin) {
				t.Fatalf("allowedOrigins %v missing bound origin %q", origins, wantBoundOrigin)
			}
			if tc.wantExtraAllow != "" && !slices.Contains(origins, tc.wantExtraAllow) {
				t.Fatalf("allowedOrigins %v missing dev origin %q", origins, tc.wantExtraAllow)
			}
		})
	}
}
