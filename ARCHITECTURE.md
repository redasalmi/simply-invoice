# Simply Invoice — Architecture

## 1. Goals & Constraints

Simply Invoice is a local-first invoicing application designed around five non-negotiable goals:

1. **Single codebase, zero OS webview drift:** Runs in the user's real browser via a local HTTP server instead of OS-bundled webviews (WebKitGTK / WKWebView / WebView2) or pre-1.0 GPU toolkits.
2. **Single self-contained executable:** One static Go binary (`CGO_ENABLED=0`) embeds the compiled SolidJS v2 SPA via `//go:embed` and cross-compiles for Linux, macOS, and Windows from any host.
3. **High performance:** Sub-millisecond localhost Go API + SQLite queries + fine-grained SolidJS v2 reactivity (no VDOM).
4. **Local SQLite first, cloud SQLite via link later:** Uses a local SQLite file by default, with a clean driver boundary to switch to or sync with a cloud SQLite / Turso (`libsql://`) database via a user-supplied URL.
5. **Financial accuracy & modern UI:** Exact integer math for money/taxes, immutable historical invoice snapshots, Tailwind CSS v4 design tokens (OKLCH light/dark themes + bundled Inter fonts), and HTML/CSS multi-template invoice previews & PDF export.

### Non-Goals (For V1)

- Multi-user RBAC / team permissions / SaaS authentication
- Payment gateway integrations or automated email delivery
- Native OS window chrome (custom frameless titlebars, native menus)

---

## 2. System Overview

```mermaid
flowchart LR
    User["User Browser (Chrome / Firefox / Safari / Edge)"]
    subgraph Binary["Single Go Executable (CGO_ENABLED=0)"]
        HTTP["chi HTTP Server (127.0.0.1:port)"]
        SPA["Embedded SolidJS v2 SPA (embed.FS)"]
        API["REST API (/api/v1/*) + Domain Validation"]
        Money["Integer Money & Tax Engine"]
        Repo["sqlc Generated Queries (database/sql)"]
        Migrator["Embedded goose Migrations"]
        Driver["DB Driver Opener"]
    end
    LocalDB[("Local SQLite File (modernc.org/sqlite)")]
    CloudDB[("Cloud SQLite / Turso (libsql://)")]

    User -- "GET / (SPA + Assets)" --> HTTP
    HTTP --> SPA
    User -- "JSON API (/api/v1/*)" --> HTTP
    HTTP --> API
    API --> Money
    API --> Repo
    Repo --> Driver
    Migrator --> Driver
    Driver -- "Default (Local)" --> LocalDB
    Driver -. "Optional Link (Local + Sync / Remote)" .-> CloudDB
```

### Runtime Lifecycle

1. Load user configuration from `os.UserConfigDir()/simply-invoice/config.json` (overridable via CLI flags `--db`, `--addr`, `--no-open`).
2. Open the configured database (`local` SQLite file at the user-configured folder/path, defaulting to `os.UserConfigDir()/simply-invoice/simply-invoice.db` until changed in Settings).
3. Run embedded `goose` SQL migrations automatically on startup and seed default `user_settings` if absent.
4. Bind the HTTP server strictly to `127.0.0.1` (default port `8080`, or ephemeral `:0` fallback if busy when auto-launched).
5. Open the default OS browser to `http://127.0.0.1:<port>` (unless `--no-open` is passed).
6. On `SIGINT` / `SIGTERM`, drain HTTP requests gracefully, run `PRAGMA wal_checkpoint(TRUNCATE)` for local SQLite, and close the DB pool.

---

## 3. Repository Layout

```text
simply-invoice/
├── ARCHITECTURE.md
├── PLAN.md
├── Makefile                     # Dev, build, sqlc generate, test, cross-compile targets
├── go.mod
├── go.sum
├── sqlc.yaml
├── main.go                      # CLI flags, startup lifecycle, browser launch, graceful shutdown
├── internal/
│   ├── api/                     # HTTP router (chi), middleware, JSON helpers, route handlers
│   │   ├── server.go
│   │   ├── routes.go
│   │   ├── middleware.go        # Logging, recovery, localhost Host/Origin guard, body limit
│   │   ├── json.go              # Consistent response & validation error envelopes
│   │   ├── spa.go               # embed.FS static asset server + index.html SPA fallback
│   │   ├── companies.go
│   │   ├── customers.go
│   │   ├── services.go
│   │   ├── taxes.go
│   │   ├── invoices.go
│   │   ├── settings.go
│   │   └── db_connection.go     # Inspect/test/switch local or cloud SQLite link
│   ├── config/                  # OS config dir persistence (DB mode, path/URL, preferences)
│   ├── db/
│   │   ├── db.go                # Driver opener (local modernc SQLite / Turso sync / remote libSQL)
│   │   ├── migrate.go           # embed.FS + goose/v3 migration runner
│   │   ├── migrations/          # Versioned SQL migrations (00001_init.sql, ...)
│   │   ├── queries/             # Hand-written SQL files consumed by sqlc
│   │   └── sqlc/                # Generated type-safe Go code (do not hand-edit)
│   ├── money/                   # Authoritative integer minor-unit & tax-calculation package
│   ├── domain/                  # Validation rules, invoice state machine, pagination helpers
│   └── webembed/                # //go:embed dist/* (built frontend assets)
└── web/                         # SolidJS v2 + Vite + Tailwind v4 SPA
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts           # @solidjs/vite-plugin + @tailwindcss/vite + /api dev proxy
    ├── index.html
    └── src/
        ├── index.tsx
        ├── router.ts            # @solidjs/router v2 createRouter + typed `paths`
        ├── styles/
        │   ├── app.css          # Tailwind v4 + OKLCH light/dark theme tokens
        │   ├── print.css        # @page & print-specific invoice rules
        │   └── inter/           # Bundled local Inter variable fonts
        ├── lib/
        │   ├── api.ts           # Typed fetch wrapper + ApiError handling
        │   ├── money.ts         # Display formatting (Intl.NumberFormat) + minor-unit helpers
        │   ├── currencies.ts    # ISO-4217 currency codes + minor-unit decimals (0, 2, 3)
        │   ├── countries.ts
        │   └── markdown.ts      # Safe Markdown → HTML rendering for notes & templates
        ├── components/
        │   ├── ui/              # Owned Kobalte v2 + corvu + Tailwind v4 + cva primitives
        │   ├── layout/          # App shell, sidebar, theme switcher, DB status indicator
        │   └── invoice-templates/
        │       ├── registry.ts  # Template metadata & selector
        │       ├── ClassicTemplate.tsx
        │       └── MinimalTemplate.tsx
        └── routes/
            ├── dashboard/
            ├── companies/
            ├── customers/
            ├── services/
            ├── taxes/
            ├── invoices/
            └── settings/
```

---

## 4. Database Architecture

### 4.1 Local SQLite Now, Cloud SQLite via Link Later

All database access uses Go's standard `database/sql` interface paired with **`sqlc`**-generated query code. Business logic never imports a specific SQLite driver directly.

| Mode | Driver | CGO | Behavior |
| :--- | :--- | :--- | :--- |
| **`local` (Default)** | `modernc.org/sqlite` | `CGO_ENABLED=0` | Pure-Go SQLite against a local `.db` file. |
| **`turso_sync` (Cloud Link + Local Cache)** | `turso.tech/database/tursogo` | `CGO_ENABLED=0` (`purego`) | Local file for instant offline reads/writes + explicit/periodic push/pull sync to `libsql://...`. |
| **`remote` (Direct Cloud Link)** | `github.com/tursodatabase/libsql-client-go` | `CGO_ENABLED=0` | Direct HTTP/WebSocket queries to a remote libSQL/Turso URL. |

**Mandatory Local SQLite Connection Settings:**

- DSN pragmas: `file:<path>?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)&_pragma=synchronous(NORMAL)`
- Pool limit: `db.SetMaxOpenConns(1)` for local SQLite to eliminate `SQLITE_BUSY` writer contention.
- Migrations: `goose/v3` using `embed.FS` with dialect `"sqlite3"`, executed automatically on startup and whenever the user switches database targets.

**User-Configurable Local DB Folder (Settings):**

- Users can store their SQLite database in **any folder** on their machine via **Settings → Database**, persisted in `os.UserConfigDir()/simply-invoice/config.json` (never inside the SQLite file itself, since the app needs it before opening the DB).
- Because browsers hide absolute filesystem paths on `<input type="file">`, the Go backend exposes a local directory-browser endpoint (`GET /api/v1/fs/browse?path=...`) alongside a direct path input, working identically across Linux, macOS, and Windows with no native dialog dependencies.
- Switching locations supports two safe actions:
  1. **Move/Copy current database** — exports a consistent snapshot to the target folder via `VACUUM INTO`, verifies it, switches the live DB pool (guarded by `sync.RWMutex`), and updates `config.json` without restarting.
  2. **Open/Create at target folder** — opens an existing `.db` in that folder (or creates a new one), runs embedded migrations, and switches the live DB pool.

### 4.2 Core Schema Principles (Fixing Past Iterations)

Compared to earlier iterations in this repository, the schema enforces six critical invariants:

1. **UUIDv7 primary keys (`TEXT(36)`):** Time-ordered UUIDs generated in Go (`github.com/google/uuid` `uuid.NewV7()`) so keyset pagination sorts chronologically without separate composite cursors.
2. **Exact integer arithmetic for money, tax rates, and quantities:**
   - Money columns store **integer minor units** (`INTEGER`, e.g., `$12.50` = `1250` for USD with 2 decimals, `¥1000` = `1000` for JPY with 0 decimals).
   - Percentage taxes store **basis points** (`rate_bps INTEGER`, e.g., `20.00%` = `2000`, `7.50%` = `750`).
   - Fixed-amount taxes store `fixed_amount_minor INTEGER`.
   - Line-item quantities store **thousandths** (`quantity_milli INTEGER`, e.g., `1` = `1000`, `1.5` = `1500`, `0.25` = `250`) to support fractional hours/units without floating-point error.
3. **Inlined addresses on `companies` and `customers`:** Removes the separate `addresses_table` whose inverted `ON DELETE CASCADE` previously left orphaned addresses on delete.
4. **Immutable historical invoice snapshots:**
   - `invoices` snapshots company details (name, email, phone, tax/registration numbers & labels, address, additional info) and customer details at issue time.
   - `invoice_services` snapshots service name, description, unit price minor, tax name, tax type, tax rate/amount, and computed line totals (`subtotal_minor`, `tax_minor`, `total_minor`).
   - Editing a service rate, tax rate, or customer address later never mutates past invoices.
   - FKs from `invoices` and `invoice_services` to master tables use `ON DELETE RESTRICT`; users deactivate (`status = 'inactive'`) master records instead of hard-deleting referenced ones.
5. **Reliable per-company sequential numbering:**
   - `invoices` stores `sequence_number INTEGER` alongside `identifier TEXT NOT NULL` and `UNIQUE(company_id, identifier)`.
   - Incremental numbering queries `COALESCE(MAX(sequence_number), 0) + 1 WHERE company_id = ?`, fixing the lexicographical `'9' > '10'` text sort bug.
6. **Markdown text instead of React-locked PortableText JSON:**
   - `additional_information` and `notes` store plain Markdown `TEXT`—portable across frameworks, editable cleanly, and directly renderable in HTML/PDF invoice templates.

### 4.3 Relational Schema (V1 Baseline)

```sql
-- companies
CREATE TABLE companies (
    company_id                TEXT PRIMARY KEY,           -- UUIDv7
    name                      TEXT NOT NULL,
    email                     TEXT NOT NULL,
    phone                     TEXT,
    tax_number                TEXT,                       -- e.g. VAT, EIN, ICE, GSTIN
    tax_number_label          TEXT,                       -- Display label e.g. 'VAT', 'EIN' (defaults to 'Tax ID')
    registration_number       TEXT,                       -- Optional business reg no. e.g. CRN, SIRET, RC
    registration_number_label TEXT,                       -- Display label e.g. 'CRN', 'SIRET', 'RC'
    logo_data_url             TEXT,                       -- Optional resized data URI / local asset ref
    address1               TEXT NOT NULL,
    address2               TEXT,
    city                   TEXT NOT NULL,
    province               TEXT,
    zip                    TEXT NOT NULL,
    country                TEXT NOT NULL,                 -- ISO-3166 alpha-2
    default_currency       TEXT NOT NULL DEFAULT 'USD',   -- ISO-4217
    default_locale         TEXT NOT NULL DEFAULT 'en-US',
    additional_information TEXT,                          -- Markdown
    status                 TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_companies_name ON companies (name);
CREATE INDEX idx_companies_status ON companies (status);

-- customers
CREATE TABLE customers (
    customer_id            TEXT PRIMARY KEY,              -- UUIDv7
    name                   TEXT NOT NULL,
    email                  TEXT NOT NULL,
    phone                  TEXT,
    tax_number             TEXT,                          -- e.g. VAT, EIN, ICE, GSTIN
    tax_number_label       TEXT,                          -- Display label e.g. 'VAT', 'EIN' (defaults to 'Tax ID')
    address1               TEXT NOT NULL,
    address2               TEXT,
    city                   TEXT NOT NULL,
    province               TEXT,
    zip                    TEXT NOT NULL,
    country                TEXT NOT NULL,                 -- ISO-3166 alpha-2
    additional_information TEXT,                          -- Markdown
    status                 TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_customers_name ON customers (name);
CREATE INDEX idx_customers_email ON customers (email);
CREATE INDEX idx_customers_status ON customers (status);

-- services
CREATE TABLE services (
    service_id        TEXT PRIMARY KEY,                   -- UUIDv7
    name              TEXT NOT NULL,
    description       TEXT,
    unit_price_minor  INTEGER NOT NULL CHECK (unit_price_minor >= 0),
    currency          TEXT NOT NULL DEFAULT 'USD',        -- ISO-4217
    status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_services_name ON services (name);
CREATE INDEX idx_services_status ON services (status);

-- taxes
CREATE TABLE taxes (
    tax_id             TEXT PRIMARY KEY,                  -- UUIDv7
    name               TEXT NOT NULL,
    description        TEXT,
    type               TEXT NOT NULL DEFAULT 'percentage' CHECK (type IN ('percentage', 'fixed_amount')),
    rate_bps           INTEGER NOT NULL DEFAULT 0 CHECK (rate_bps >= 0),           -- e.g. 2000 = 20.00%
    fixed_amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (fixed_amount_minor >= 0), -- used when type = 'fixed_amount'
    status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_taxes_name ON taxes (name);
CREATE INDEX idx_taxes_status ON taxes (status);

-- invoices
CREATE TABLE invoices (
    invoice_id             TEXT PRIMARY KEY,              -- UUIDv7
    company_id             TEXT NOT NULL REFERENCES companies (company_id) ON DELETE RESTRICT,
    customer_id            TEXT NOT NULL REFERENCES customers (customer_id) ON DELETE RESTRICT,
    identifier             TEXT NOT NULL,
    identifier_type        TEXT NOT NULL CHECK (identifier_type IN ('incremental', 'random', 'manual')),
    sequence_number        INTEGER,                       -- Populated when identifier_type = 'incremental'
    locale                 TEXT NOT NULL,                 -- BCP 47 e.g. 'en-US', 'fr-FR'
    currency               TEXT NOT NULL,                 -- ISO-4217 e.g. 'USD', 'EUR'
    currency_decimals      INTEGER NOT NULL DEFAULT 2 CHECK (currency_decimals IN (0, 2, 3)),
    issue_date             TEXT NOT NULL,                 -- ISO-8601 date YYYY-MM-DD
    due_date               TEXT,                          -- ISO-8601 date YYYY-MM-DD
    status                 TEXT NOT NULL DEFAULT 'draft'
                           CHECK (status IN ('draft', 'sent', 'paid', 'overdue', 'cancelled')),
    template_key           TEXT NOT NULL DEFAULT 'classic',
    subtotal_minor         INTEGER NOT NULL CHECK (subtotal_minor >= 0),
    tax_total_minor        INTEGER NOT NULL CHECK (tax_total_minor >= 0),
    total_minor            INTEGER NOT NULL CHECK (total_minor >= 0),
    notes                  TEXT,                          -- Markdown
    -- Immutable snapshots captured at creation / refreshed only while status = 'draft'
    company_snapshot_json  TEXT NOT NULL,
    customer_snapshot_json TEXT NOT NULL,
    created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (company_id, identifier)
);
CREATE INDEX idx_invoices_company_seq ON invoices (company_id, sequence_number);
CREATE INDEX idx_invoices_customer ON invoices (customer_id);
CREATE INDEX idx_invoices_status ON invoices (status);
CREATE INDEX idx_invoices_issue_date ON invoices (issue_date);

-- invoice_services (line items)
CREATE TABLE invoice_services (
    invoice_service_id     TEXT PRIMARY KEY,              -- UUIDv7
    invoice_id             TEXT NOT NULL REFERENCES invoices (invoice_id) ON DELETE CASCADE,
    position               INTEGER NOT NULL DEFAULT 0,    -- Preserves explicit line-item ordering
    service_id             TEXT NOT NULL REFERENCES services (service_id) ON DELETE RESTRICT,
    tax_id                 TEXT REFERENCES taxes (tax_id) ON DELETE RESTRICT, -- Nullable for tax-exempt items
    -- Snapshot fields
    service_name           TEXT NOT NULL,
    service_description    TEXT,
    unit_price_minor       INTEGER NOT NULL CHECK (unit_price_minor >= 0),
    quantity_milli         INTEGER NOT NULL CHECK (quantity_milli > 0),       -- 1000 = 1.000 unit
    tax_name               TEXT,
    tax_type               TEXT CHECK (tax_type IS NULL OR tax_type IN ('percentage', 'fixed_amount')),
    tax_rate_bps           INTEGER NOT NULL DEFAULT 0,
    tax_fixed_amount_minor INTEGER NOT NULL DEFAULT 0,
    line_subtotal_minor    INTEGER NOT NULL CHECK (line_subtotal_minor >= 0),
    line_tax_minor         INTEGER NOT NULL CHECK (line_tax_minor >= 0),
    line_total_minor       INTEGER NOT NULL CHECK (line_total_minor >= 0),
    created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_invoice_services_invoice ON invoice_services (invoice_id, position);

-- user_settings
CREATE TABLE user_settings (
    setting_key   TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
```

### 4.4 Cursor Pagination (`LIMIT N + 1`)

Instead of running 4 queries per page (items + total + prev count + next count), list endpoints use keyset pagination on UUIDv7 primary keys:

- **Next page:** `WHERE id < :cursor ORDER BY id DESC LIMIT :limit_plus_one`
- **Previous page:** `WHERE id > :cursor ORDER BY id ASC LIMIT :limit_plus_one` (reversed in Go)
- `hasMore` is determined from `len(rows) > limit`, cutting extra count queries in half.
- Total count (`SELECT COUNT(*)`) runs in one cheap query when needed for the UI summary.

---

## 5. Backend API & Domain Layer (Go)

### 5.1 API Surface (`/api/v1`)

| Resource | Endpoints |
| :--- | :--- |
| Health & DB | `GET /api/v1/health`, `GET /api/v1/fs/browse`, `GET /api/v1/db/status`, `POST /api/v1/db/test`, `PUT /api/v1/db/config`, `POST /api/v1/db/sync`, `GET /api/v1/db/export` |
| Settings | `GET /api/v1/settings`, `PATCH /api/v1/settings` |
| Companies | `GET /api/v1/companies` (paginated + `?status=active` + `?all=true` for dropdowns), `POST`, `GET /{id}`, `PUT /{id}`, `DELETE /{id}` |
| Customers | `GET /api/v1/customers`, `POST`, `GET /{id}`, `PUT /{id}`, `DELETE /{id}` |
| Services | `GET /api/v1/services`, `POST`, `GET /{id}`, `PUT /{id}`, `DELETE /{id}` |
| Taxes | `GET /api/v1/taxes`, `POST`, `GET /{id}`, `PUT /{id}`, `DELETE /{id}` |
| Invoices | `GET /api/v1/invoices` (paginated + status/company/customer filters), `GET /api/v1/invoices/next-sequence?companyId=...`, `POST /api/v1/invoices`, `GET /api/v1/invoices/{id}`, `PUT /api/v1/invoices/{id}`, `PATCH /api/v1/invoices/{id}/status`, `DELETE /api/v1/invoices/{id}` |

### 5.2 Error & Validation Contract

All errors return a uniform JSON envelope so SolidJS v2 forms map backend errors directly to field inputs:

```json
{
  "error": {
    "code": "validation_error",
    "message": "Invalid input",
    "fields": {
      "email": "Must be a valid email address",
      "services[0].quantity": "Must be greater than 0"
    }
  }
}
```

### 5.3 Authoritative Financial Calculations (`internal/money`)

- Backend recomputes every line item and invoice total inside the create/update transaction—client-computed totals are preview-only and never trusted for persistence.
- Line subtotal: `roundHalfEven(unit_price_minor * quantity_milli / 1000)` (using `math/big` or checked `int64` arithmetic to avoid overflow).
- Percentage line tax: `roundHalfEven(line_subtotal_minor * tax_rate_bps / 10000)`.
- Fixed line tax: `tax_fixed_amount_minor`.
- Invoice `subtotal_minor`, `tax_total_minor`, `total_minor` are sums of line items.
- **Immutability rule:** Only `draft` invoices allow full editing of line items and snapshots. Once `sent`, `paid`, `overdue`, or `cancelled`, only status transitions (e.g., `sent → paid`, `sent → overdue`, `overdue → paid`, `sent → cancelled`) and `template_key` / `notes` updates (if explicitly allowed) are permitted; financial line items are locked.

### 5.4 Localhost Security

Even though the app is local-only, binding to `127.0.0.1` exposes an HTTP port to any tab open in the user's browser. Middleware enforces:

1. **Host allowlist:** Only accept `127.0.0.1:<port>` and `localhost:<port>` (blocks DNS rebinding).
2. **Origin / Sec-Fetch-Site check on mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`):** Reject requests whose `Origin` does not match the server's own origin (or Vite dev origin in dev mode).
3. **Request size caps:** `http.MaxBytesReader` (e.g., 2 MB default; 5 MB for company logo upload).
4. **No secret leakage:** Cloud DB auth tokens are never echoed back in `GET /api/v1/db/status` (only a boolean `hasAuthToken`) and never written to structured logs.

---

## 6. Frontend Architecture (SolidJS v2)

### 6.1 Core Stack

- **Framework:** `solid-js@^2.0.0` + `@solidjs/web@^2.0.0`
- **Build tool:** Vite + `@solidjs/vite-plugin` (OXC transforms) + TypeScript
- **Routing:** `@solidjs/router` v2 (`createRouter` + typed `paths` proxy, `query` cache, opt-in `preload`, `action` + `useSubmission`)
- **Styling:** Tailwind CSS v4 (`@tailwindcss/vite`), OKLCH light/dark semantic tokens (ported from `origin/feature/electron`), locally bundled Inter variable font
- **UI Primitives:** Owned copy-paste components in `web/src/components/ui/` built on `@kobalte/core@^2.0.0`, `corvu`, `class-variance-authority`, `clsx`, `tailwind-merge`, and `lucide-solid`
- **Validation:** `valibot` for fast, lightweight client-side schema validation mirroring backend rules

### 6.2 SolidJS v2 Reactive Conventions

SolidJS 2.0 integrates async directly into the reactive graph and removes several 1.x APIs. All frontend code follows v2 idioms strictly:

- **Use async `createMemo` + `@solidjs/router` `query`** for data fetching (no `createResource` or `createAsync`, which were removed in v2).
- **Use `<Loading>` + `<ErrorBoundary>`** around async route/section subtrees to handle pending and error states declaratively.
- **Use `resolve(() => memo())`** when an imperative promise is needed (e.g., event handlers or PDF export actions).
- **Use `action` + `useSubmission` (and `createOptimistic` where helpful)** for form mutations and single-flight cache revalidation.
- **Do not use removed 1.x APIs:** `batch`, `startTransition`, `useTransition`, `createResource`, `createAsync`.

### 6.3 Invoice Templates & PDF Export

- Templates live as pure SolidJS components (`ClassicTemplate.tsx`, `MinimalTemplate.tsx`, ...) accepting a normalized `InvoiceViewModel`.
- **Single source of truth for preview & PDF:**
  - Inline preview on `/invoices/:id` renders the selected template inside a scaled A4/Letter preview container with a live template switcher.
  - Clicking **Export / Print PDF** opens the dedicated print layout (`/invoices/:id/print?template=...`) styled with `@media print` and `@page { size: A4; margin: 12mm; }` rules, invoking `window.print()`.
  - Because browser rendering is identical between preview and print-to-PDF, typography, tables, page breaks (`break-inside: avoid`), and colors match 1:1 across Linux, macOS, and Windows with zero extra binary dependencies.
  - A future optional server-side PDF generator (e.g., Typst or headless browser bridge) can consume the exact same JSON invoice payload without changing the DB or API.

---

## 7. Build, Development & Testing Strategy

### 7.1 Development Mode

- Run Go backend (`go run . --no-open`) on `http://127.0.0.1:8080`.
- Run Vite dev server (`pnpm --dir web dev`) on `http://127.0.0.1:5173` with a Vite proxy forwarding `/api/*` → `http://127.0.0.1:8080`.
- Instant frontend HMR without recompiling Go; Go backend restarts cleanly via `air` or `go run`.

### 7.2 Production Single Binary

```sh
pnpm --dir web build
# Output copied/built into internal/webembed/dist
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o bin/simply-invoice .
```

Cross-compilation requires zero C toolchains:

- `GOOS=linux GOARCH=amd64` / `arm64`
- `GOOS=darwin GOARCH=arm64` / `amd64`
- `GOOS=windows GOARCH=amd64`

### 7.3 Verification Layers

1. **Go Unit Tests:** `internal/money` (rounding edge cases, 0/2/3 decimal currencies, fixed vs percentage tax, fractional quantities, overflow checks) and `internal/domain` validation/state-transition rules.
2. **SQLite Integration Tests:** Real in-memory (`file::memory:?cache=shared`) and temp-file SQLite databases running the embedded `goose` migrations and every `sqlc` query + transaction (including FK restriction, snapshot immutability, and pagination edge cases).
3. **HTTP Handler Tests:** `httptest` covering happy paths, field-level validation errors, localhost Host/Origin guards, and SPA fallback routing.
4. **Frontend & Browser Verification:** Typecheck (`tsc --noEmit`), lint (`oxlint`), Vitest unit tests for money/form helpers, and end-to-end browser verification of the built single binary across desktop and narrow viewports.
