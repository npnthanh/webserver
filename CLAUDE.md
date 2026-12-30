# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Project

EMS (energy management system) web app: an admin portal for managing projects, devices, meter points, accounts, emission factors and gateways, plus a per-project customer dashboard (energy and power-quality charts, cost, greenhouse-gas emissions, alerts, reports, system diagram). Field gateways POST meter telemetry to the server. The UI text, route segments and code comments are in Vietnamese (`du-an` = project, `thiet-bi` = devices, `tai-khoan` = accounts, `he-so-phat-thai` = emission factors, `khi-nha-kinh` = GHG, `canh-bao` = alerts, `bao-cao` = reports, `so-do` = diagram). Keep new user-facing strings in Vietnamese.

Stack: Next.js 16 App Router (see AGENTS.md: read `node_modules/next/dist/docs/` before using Next APIs), React 19, Tailwind v4, `mysql2` against MariaDB/MySQL, `@xyflow/react` for the system diagram. Package manager is pnpm. There is no test suite.

## Commands

- `pnpm dev`: dev server
- `pnpm lint`: ESLint (flat config, `eslint-config-next`)
- `pnpm exec tsc --noEmit`: type-check (no script for it)
- `pnpm build`: runs `scripts/hostinger-build.mjs`, not a plain `next build` (see Deployment)
- `pnpm db:init`: applies `database/schema.sql` to local XAMPP MariaDB (creates `ems_local`). Safe to re-run. Uses `MYSQL_BIN` or `C:\xampp\mysql\bin\mysql.exe`.
- `node scripts/gateway-tcp.mjs`: raw-TCP to HTTP bridge for firmware that speaks plain TCP. It forwards to `GATEWAY_INGEST_URL` (default `http://127.0.0.1:3005/api/gateway`).

DB connection env vars: `DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME`, with `MYSQL_*` equivalents as fallbacks. Defaults are `127.0.0.1:3306`, `root`, empty password, `ems_local`. `GATEWAY_UPSTREAM_URL` sets an upstream server that gateway data is synced from; not set (or `off`/`none`) means no sync.

## Architecture

**Data access goes through one generic route.** Client components never query the DB directly. They call `dbFetch(resource)` from `lib/db-client.ts`, which hits `app/api/ems/[resource]/route.ts`. That single large handler implements GET/POST/PUT/DELETE for every resource in its `RESOURCE_NAMES` set as `if (resource === "...")` branches, and checks permissions with `requirePermission`. To add a resource or field, edit this route plus the matching `lib/<resource>.ts` types/normalizers. After a mutation the client calls `emitDbChange(resource)`, which fires a `window` event `ems-<resource>-changed` that other components listen to so they refetch.

**Server vs. shared lib modules.** Files that import `server-only` (`server-db.ts`, `server-auth.ts`, `server-projects.ts`, `server-client-meters.ts`, `gateway-store.ts`) must not be imported from client components. The other `lib/*.ts` files hold shared types, normalizers and constants used on both sides.

**Schema is partly self-migrating.** Besides `database/schema.sql`, many modules create or alter tables lazily at runtime: `ensureGatewaySchema`, `ensureAccountProjectsSchema`, `ensureCustomerAccountsSchema`, and the `ensure*`/`*Ready` promises in the EMS route. They use `ALTER ... ADD COLUMN` with errors swallowed and record versions in `schema_migrations`. When you change the schema, update `database/schema.sql` (local) and `database/hostinger_schema.sql` (a full MariaDB dump including data, used for production), and add the idempotent runtime migration if existing deployments need it.

**Gateway pipeline.** Firmware POSTs JSON to `/api/gateway`. `middleware.ts` also rewrites `POST /` there, because some firmware only knows IP:port. `lib/gateway-protocol.ts` parses the packet, validates CRC/checksum and builds the ACK. `lib/gateway-hmac.ts` verifies optional per-gateway HMAC. `lib/gateway-store.ts` (the largest module) persists to `gateway_packets` / `gateway_samples` / `gateway_devices`, handles thresholds and alarms, syncs live and historical data from the upstream server, and serves all chart and series queries (`getProjectGatewaySeries`, daily energy, energy slots, list telemetry). These queries use an in-memory TTL cache. Meters link to gateway data by serial number (`meter_points.serial_number`, falling back to `devices.serial_number`). The `gateway_*` tables are large, so avoid unbounded `ORDER BY` on them (see commit aaf9686).

**Gateway storage.** `lib/server-gateway-storage.ts` converts `gateway_samples` / `gateway_packets` once, from the background scheduler, to compressed tables partitioned by day (automatic up to 50,000 rows; bigger tables need `GATEWAY_STORAGE_CONVERT=1` and a restart at a quiet time). `gateway_samples` is then clustered by `(meter_id, received_at, ...)` and `id` is only a secondary key. Retention (`GATEWAY_RAW_RETENTION_DAYS`, default 90; `GATEWAY_PACKET_RETENTION_DAYS`, default 2) drops whole days; older days are read from `gateway_rollup_15m`. Other knobs: `GATEWAY_CACHE_MB` (default 100), `DB_POOL_SIZE` (default 4). Inside a transaction never query through the pool (`queryRows`/`emsDb`): with a small pool, concurrent packets deadlock waiting for a connection. Read what you need before `getConnection()`. `/cau-hinh/website/tai-nguyen` (Admin only, `lib/server-resources.ts`) shows disk / database / RAM / CPU and forecasts days until the disk is full from the daily `server_resource_daily` row the scheduler writes. The charts page loads only the selected points and the open tab's parameters (`lib/chart-samples.ts`, column format in `lib/chart-series.ts`).

**Alert log.** One exceedance = one row: `occurred_at` is the start, `last_at` the latest exceeding reading, `value` the most extreme one. Two writers record it: `lib/server-alert-engine.ts` (`alert_events`, ids `THR-…`, thresholds of the project) and `insertAcceptedAlarms` / `extendOpenAlarms` in `gateway-store.ts` (`gateway_alarms`, `source = 'threshold'`, per packet). Readings at most "Thời gian xác định ngoại tuyến" apart belong to the same exceedance. GET `alert-events` merges both sources, plus rows from before 3.0.5 (one per hour / per packet), with `lib/alert-merge.ts`. mysql2 runs with `FOUND_ROWS`, so `ON DUPLICATE KEY UPDATE` also returns `affectedRows = 1` for an unchanged row: use `INSERT IGNORE` to find out whether a row is new. `alert_events.meter_point_id` is `ON DELETE SET NULL`, so saving the meter point list updates existing points in place and deletes only the removed ones; never go back to delete-all-and-reinsert.

**Report baseline.** The comparison report reads the real figures of the previous period, the same period last month or last year (`components/client/reportPeriod.ts`). A running period is compared with the same elapsed part of the baseline, like the home page (`lib/server-dashboard.ts`). Data loads by whole days; a custom range with hours is clipped with `clipEnergySlots`.

**Report chart.** `chartPeriods` / `trimChartBars` (`reportPeriod.ts`) decide the bars of the consumption chart, `chartLayout` (`lib/report-render.ts`) lays them out in up to 3 columns for the preview, the PDF and custom designs. Never `slice` the bars: a period without data is `value: null` and prints "—". `max` of the design's chart block is the number of bars per column, not a limit.

**Auth.** Login creates a row in `auth_sessions` and sets an HTTP-only cookie holding the token. The DB stores only its sha256. `getServerSession()` resolves it against `accounts` (admin portal, roles `Admin`/`Manage`, project scope via `account_projects`) or `customer_accounts` (customer portal, bound to one `projectId`). `lib/permissions.ts` maps roles to permissions and paths to required permissions. Client-side gating lives in `components/auth/AuthGuard.tsx` and `lib/auth.ts` (`getAuthRedirect`). `middleware.ts` also strips malformed `next-action` headers.

**Routing.** Admin pages are at top-level Vietnamese segments (`/du-an`, `/tao-du-an`, `/chinh-sua-du-an/[id]/...`, `/thiet-bi`, `/gateway`, ...). The customer dashboard is `/du-an/[id]/*`: its `layout.tsx` loads the project server-side and wraps pages in `components/client/ClientShell.tsx`, and the chart and dashboard components live in `components/client/`.

**Time.** All bucketing and display uses Vietnam time (UTC+7) via `lib/vietnam-time.ts`. Don't rely on the server's local timezone.

## Versioning

Every update pushed to `main` must bump the version in three places that must match: a new entry at the top of `RELEASES` in `lib/changelog.ts` (server-only, served to Admins on the `/about` page via `/api/ems/changelog`), `APP_VERSION` / `APP_RELEASE_DATE` in `lib/version.ts` (shown in the sidebar and on `/about`), and `version` in `package.json`. Major = system-wide change, minor = new feature, patch = fix or small tweak. Write entries in Vietnamese for end users; never include security details, customer names or server addresses.

Every page sets its browser tab title with `export const metadata = { title: "..." }` (root template adds `| <site name>`; project segments add `– <project name>`). Add one when you add a page.

## Deployment (Hostinger)

Production runs on Hostinger shared hosting through Passenger using the custom `server.js` (`next()` + `http.createServer`, port taken from `PORT`). `scripts/hostinger-build.mjs` fixes file permissions and runs `next build --webpack` with limited parallelism (see also `experimental.cpus: 2` in `next.config.mjs`). If the native Tailwind/LightningCSS bindings can't load on the host (old GLIBC) or `FORCE_PRECOMPILED_CSS=1` is set, it temporarily swaps `app/globals.css` for `app/globals.compiled.css` and disables PostCSS. That means `globals.compiled.css` is a checked-in, pre-built CSS bundle, and it must be regenerated and committed whenever styles or Tailwind classes change, or production styling will drift.
