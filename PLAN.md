# Simply Invoice — Implementation Plan (Go + SolidJS v2)

> **Guiding Rule:** Ship a working **vertical slice through Invoices + PDF Export** before adding secondary polish or cloud sync. Previous rewrites stalled rebuilding 4 CRUD tables repeatedly—this plan gets to usable invoicing as fast as possible while keeping the architecture clean.

---

## Phase 0: Workspace & Single-Binary Skeleton

**Goal:** Establish the Go + SolidJS v2 monorepo, fix the starter DB/server scaffolding, and prove the single-executable build works end to end.

### Tasks

- [ ] Clean up starter files from the previous scaffold ([main.go](file:///mnt/data/Dev/reda/simply-invoice/main.go), [internal/api/](file:///mnt/data/Dev/reda/simply-invoice/internal/api), [internal/db/db.go](file:///mnt/data/Dev/reda/simply-invoice/internal/db/db.go)):
  - Add CLI flags (`--addr`, `--db`, `--no-open`) and graceful shutdown (`signal.NotifyContext`).
  - Add localhost security middleware (Host allowlist, Origin/Sec-Fetch-Site guard on mutating requests, `MaxBytesReader`).
  - Add `/api/v1/health` and uniform JSON response/error helpers (`internal/api/json.go`).
  - Add `internal/webembed/` (`//go:embed`) and SPA fallback handler (`internal/api/spa.go`).
- [ ] Initialize `web/` with Vite + SolidJS v2 (`solid-js@^2.0.0`, `@solidjs/web@^2.0.0`, `@solidjs/router` v2, `@solidjs/vite-plugin`), TypeScript, Tailwind CSS v4, `@kobalte/core@^2.0.0`, `corvu`, `lucide-solid`, `valibot`, and `oxlint`.
- [ ] Port the OKLCH light/dark CSS tokens and local Inter fonts from `origin/feature/electron` into `web/src/styles/`.
- [ ] Configure Vite `/api` dev proxy (`:5173` → `:8080`) and build output into `internal/webembed/dist`.
- [ ] Add `Makefile` targets: `dev-api`, `dev-web`, `sqlc`, `test`, `build`, `build-all`.

### Exit Gate

- Dev mode: Vite HMR serves SolidJS v2 UI and fetches `/api/v1/health` from Go.
- Production mode: `CGO_ENABLED=0 go build` produces a single binary that starts on `127.0.0.1`, serves the embedded SolidJS v2 app, and passes `go test ./...`.

---

## Phase 1: Database Foundation, Migrations & `sqlc`

**Goal:** Lock in the corrected SQLite schema, embedded migrations, `sqlc` codegen, and OS config management.

### Tasks

- [ ] Implement `internal/config/` to read/write `os.UserConfigDir()/simply-invoice/config.json` (active DB mode, user-chosen local DB folder/path, optional cloud URL; token permissions `0600`).
- [ ] Implement `internal/db/db.go` (and a `sync.RWMutex`-guarded DB manager) using `modernc.org/sqlite` with mandatory DSN pragmas (`WAL`, `busy_timeout=5000`, `foreign_keys=ON`, `synchronous=NORMAL`), `SetMaxOpenConns(1)`, live DB switching (`VACUUM INTO` copy/move or open/create), and clean `Close()` with WAL checkpoint.
- [ ] Write `internal/db/migrations/00001_init.sql` covering all 7 tables (`companies`, `customers`, `services`, `taxes`, `invoices`, `invoice_services`, `user_settings`) with UUIDv7 keys, integer money/rate/quantity columns, inlined addresses, snapshot columns, `CHECK` constraints, and indexes.
- [ ] Wire `internal/db/migrate.go` with `embed.FS` + `goose/v3` auto-running on startup + default `user_settings` seeding.
- [ ] Add `sqlc.yaml` pointing at `internal/db/migrations` and `internal/db/queries/`, and verify `sqlc generate`.
- [ ] Write Go integration tests verifying migrations run cleanly on a fresh DB, foreign key constraints (`RESTRICT` / `CASCADE`) are enforced, and WAL mode is active.

### Exit Gate

- Fresh launch creates the SQLite DB, applies all migrations, and passes all `internal/db` integration tests.

---

## Phase 2: Money Engine, Shared UI Kit & Reference Data CRUD

**Goal:** Build the authoritative integer financial engine, core SolidJS v2 UI primitives, and CRUD for Companies, Customers, Services, Taxes, and Settings.

### Tasks

- [ ] Build `internal/money/` with exact integer calculations (`LineTotals`, `InvoiceTotals`, `roundHalfEven`, ISO-4217 decimal lookup) and exhaustive table-driven unit tests.
- [ ] Build `internal/domain/` shared helpers: UUIDv7 generator, `LIMIT N + 1` cursor pagination decoder/encoder, field-level validation accumulator.
- [ ] Write `sqlc` queries + Go REST handlers + `httptest` tests for:
  - `companies` (CRUD + active filter + `?all=true` for dropdowns + `DELETE` conflict error when referenced by invoices)
  - `customers` (CRUD + active filter + `?all=true`)
  - `services` (CRUD + active filter + `?all=true`)
  - `taxes` (CRUD + active filter + `?all=true`)
  - `user_settings` (`GET` + `PATCH` for table page sizes, default company, theme, default locale/currency)
  - Local DB folder management (`GET /api/v1/db/status`, `GET /api/v1/fs/browse`, `PUT /api/v1/db/config` for local path switching with move/copy vs. open/create, `GET /api/v1/db/export`)
- [ ] Build core SolidJS v2 UI kit in `web/src/components/ui/` (Kobalte v2 + corvu + Tailwind v4):
  - `Button`, `Input`, `NumberInput` (currency & percentage aware), `Textarea` (Markdown), `Select`, `Combobox`, `Dialog` / `AlertDialog`, `Table`, `Badge`, `FormField`, `Pagination`, `Skeleton` / `<Loading>` fallback, `Toast`.
- [ ] Build App Shell (`Sidebar`, header, theme switcher) and typed `@solidjs/router` v2 routes + CRUD views for Companies, Customers, Services, Taxes, and Settings (including **Database Location** folder picker + backup export).

### Exit Gate

- Users can create, edit, deactivate, paginate, and delete (with safe FK protection) Companies, Customers, Services, and Taxes, configure a default company and items-per-page, and choose/switch any local folder on their machine for the SQLite database without restarting.
- All Go unit/integration/handler tests and frontend typecheck/lint pass.

---

## Phase 3: Invoices End-to-End (Core Product Value)

**Goal:** Complete the entire invoice workflow—creation, line items, live math, immutable snapshots, status lifecycle, editing drafts, and listing/filtering.

### Tasks

- [ ] Implement `sqlc` queries & transactional service logic in Go for invoices:
  - `GET /api/v1/invoices/next-sequence?companyId=...` using `MAX(sequence_number) + 1`.
  - `POST /api/v1/invoices`: validates references, snapshots company + customer + every service/tax line item, recomputes authoritative totals via `internal/money`, inserts `invoices` + ordered `invoice_services` atomically in a single transaction.
  - `GET /api/v1/invoices` (cursor pagination + filters by `status`, `companyId`, `customerId`, search by `identifier`) and `GET /api/v1/invoices/{id}` (with ordered line items).
  - `PUT /api/v1/invoices/{id}`: full edit allowed only when `status = 'draft'` (re-snapshots and recalculates totals atomically); rejects financial edits on non-draft invoices with `409 Conflict`.
  - `PATCH /api/v1/invoices/{id}/status`: validated status transitions (`draft ↔ sent`, `sent → paid/overdue/cancelled`, `overdue → paid/cancelled`, etc.) and `template_key` switch.
  - `DELETE /api/v1/invoices/{id}`: deletes draft (or confirms delete) with cascade to `invoice_services`.
- [ ] Build SolidJS v2 Invoice UI:
  - Invoice list with status badges, filters, cursor pagination, and quick actions (Preview/Print, Edit Draft, Mark Paid, Delete).
  - Invoice Create / Edit form:
    - Company & Customer searchable comboboxes (pre-selecting default company on create).
    - Invoice ID type (`incremental`, `random`, `manual`) with automatic next-sequence fetch.
    - Locale & currency selectors + issue date / due date.
    - Dynamic line-item table (add/remove/reorder rows, select service + optional tax, edit quantity/description, live integer subtotal/tax/total summary).
    - Markdown notes field.
  - Dashboard route (`/`) with real summary cards (draft/sent/paid/overdue counts & totals grouped by currency, recent invoices, quick "New Invoice" CTA).

### Exit Gate

- Creating an invoice, editing the underlying service/tax/customer afterward, and reopening the invoice proves historical snapshot data and totals remain unchanged.
- Draft vs. finalized edit guards and sequential numbering (`9 → 10`) are covered by Go integration tests and verified in the browser.

---

## Phase 4: Invoice Templates, Live Preview & PDF Export

**Goal:** Deliver crisp, customizable invoice documents where live preview and exported PDF are pixel-identical across all OSes.

### Tasks

- [ ] Add Markdown rendering utility (`web/src/lib/markdown.ts`, sanitized output) for company additional info and invoice notes.
- [ ] Add company logo support (upload PNG/SVG/WebP, resize/validate size on backend, persist cleanly on company + snapshot into invoices).
- [ ] Build template system in `web/src/components/invoice-templates/`:
  - `InvoiceViewModel` adapter mapping API invoice + snapshots + formatted currency/dates.
  - **Classic** template (traditional business header, bordered line-item table, tax breakdown, notes footer).
  - **Minimal** template (modern clean typography, subtle dividers, high-contrast summary block).
  - Template registry allowing an invoice to store its default `template_key` while previewing/exporting with any available template.
- [ ] Build Invoice Detail & Live Preview page (`/invoices/:id`) with template switcher and status action bar.
- [ ] Build Print/PDF route (`/invoices/:id/print?template=...`) with `@page` print CSS, multi-page table header repetition (`thead { display: table-header-group; }`), and `break-inside: avoid` on rows/totals.

### Exit Gate

- Multi-page invoices (e.g., 25+ line items), long addresses/names, Markdown notes, and both templates preview cleanly and export to PDF via browser print across desktop viewports without layout overflow or clipped totals.

---

## Phase 5: Cloud SQLite Link & Sync (`Turso / libSQL`)

**Goal:** Let users start on a local SQLite file and seamlessly attach a cloud SQLite link later without changing any app code or queries.

### Tasks

- [ ] Extend `internal/db/db.go` driver factory to support:
  - `local` (`modernc.org/sqlite`)
  - `turso_sync` (`turso.tech/database/tursogo`: local replica file + `libsql://` remote URL + auth token, still `CGO_ENABLED=0`)
  - `remote` (`libsql-client-go` direct connection if desired)
- [ ] Extend DB management endpoints for cloud targets:
  - `GET /api/v1/db/status` (include redacted remote host, last sync timestamp, connectivity state).
  - `POST /api/v1/db/test` (validates a `libsql://` link + token before saving).
  - `PUT /api/v1/db/config` (extend to switch between local and cloud targets, running embedded migrations on the new target and swapping the active pool safely).
  - `POST /api/v1/db/sync` (triggers manual sync in `turso_sync` mode) + optional background sync ticker.
- [ ] Extend Settings → Database UI:
  - Add Cloud SQLite link (`libsql://...` + auth token) section with "Test Connection" and live sync status indicator in the sidebar.

### Exit Gate

- Switching from a local DB to a cloud SQLite link works without restarting manually, runs migrations cleanly, and preserves `CGO_ENABLED=0` single-binary compilation.

---

## Phase 6: Polish, Cross-OS Verification & Release

**Goal:** Harden the single executable for real daily use across Linux, macOS, and Windows.

### Tasks

- [ ] Stress-test UI with worst-case data (long company/customer names, 0/3-decimal currencies like JPY/KWD, empty states, 30+ line items, narrow viewports).
- [ ] Add keyboard ergonomics (quick search/command jump or Escape/Enter dialog handling, form error auto-focus).
- [ ] Verify cross-compilation (`Makefile build-all`) produces working binaries for `linux/amd64`, `linux/arm64`, `darwin/arm64`, `darwin/amd64`, and `windows/amd64`.
- [ ] Verify browser launch behavior on Linux (`xdg-open`), macOS (`open`), and Windows (`rundll32`/`cmd /c start`) plus `--no-open` / `--addr` / `--db` flags.
- [ ] Update `README.md` with clear install, build, dev, and CLI usage instructions.

---

## Decisions Locked In (Do Not Re-Litigate Mid-Build)

1. **Backend:** Go + `chi` + `database/sql` + `sqlc` + `goose` + `modernc.org/sqlite` (and `tursogo` in Phase 5).
2. **Frontend:** SolidJS v2 + `@solidjs/router` v2 + Vite + Tailwind v4 + Kobalte v2 + corvu.
3. **Distribution:** Single Go binary (`CGO_ENABLED=0`, `//go:embed`) serving localhost + opening default browser.
4. **Money & History:** Integer minor units everywhere; immutable snapshots on invoices and line items.
5. **Rich Text & PDF:** Markdown text (no PortableText) + HTML/CSS invoice templates (no `@react-pdf/renderer`).

## Explicitly Deferred (Post-V1 Backlog)

- Server-side headless PDF generation (e.g., Typst or CDP) for 1-click silent download without the print dialog
- Multi-currency invoice conversion / exchange rates
- Recurring invoices & automated reminders
- CSV/JSON bulk import & accounting export
- Optional OS system tray wrapper
