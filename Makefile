BINARY_NAME := simply-invoice
VERSION ?= dev
LDFLAGS := -s -w -X main.version=$(VERSION)

.PHONY: dev-api dev-web build-web build build-all test test-go test-web lint fmt check clean

dev-api:
	go run . --no-open --dev-origin http://127.0.0.1:5173

dev-web:
	pnpm --dir web dev

build-web:
	pnpm --dir web build
	touch internal/webembed/dist/.gitkeep

build: build-web
	CGO_ENABLED=0 go build -trimpath -ldflags="$(LDFLAGS)" -o bin/$(BINARY_NAME) .

build-all: build-web
	CGO_ENABLED=0 GOOS=linux   GOARCH=amd64 go build -trimpath -ldflags="$(LDFLAGS)" -o bin/$(BINARY_NAME)-linux-amd64 .
	CGO_ENABLED=0 GOOS=linux   GOARCH=arm64 go build -trimpath -ldflags="$(LDFLAGS)" -o bin/$(BINARY_NAME)-linux-arm64 .
	CGO_ENABLED=0 GOOS=darwin  GOARCH=arm64 go build -trimpath -ldflags="$(LDFLAGS)" -o bin/$(BINARY_NAME)-darwin-arm64 .
	CGO_ENABLED=0 GOOS=darwin  GOARCH=amd64 go build -trimpath -ldflags="$(LDFLAGS)" -o bin/$(BINARY_NAME)-darwin-amd64 .
	CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="$(LDFLAGS)" -o bin/$(BINARY_NAME)-windows-amd64.exe .

test-go:
	go test -race -v ./...

test-web:
	pnpm --dir web typecheck

test: test-go test-web

lint:
	@unformatted=$$(gofmt -l .); if [ -n "$$unformatted" ]; then echo "Unformatted Go files:"; echo "$$unformatted"; exit 1; fi
	go vet ./...
	pnpm --dir web lint
	pnpm --dir web fmt:check

check: lint test

fmt:
	gofmt -w .
	pnpm --dir web fmt

clean:
	rm -rf bin/ internal/webembed/dist/*
	touch internal/webembed/dist/.gitkeep
