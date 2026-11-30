# Stage A1 — Platform Foundation (TDD Evidence)

> Source plan: `docs/superpowers/plans/2026-11-30-stage-a1-platform-foundation.md`
> Roadmap: `docs/2026-11-30-sse-unified-roadmap.md`
> Scope: reusable rate-limit middleware, structured request/error logging, Prometheus `/metrics`.
> No database migrations in this stage.

## User journeys

- As an operator, I want a global per-IP request limit so a single client cannot exhaust the API.
- As an operator, I want each API error/request emitted as structured JSON with a request id, so logs are searchable and secrets are redacted.
- As an SRE, I want a Prometheus `/metrics` endpoint with request count and latency, so I can build dashboards and alerts.

## Task report

| Task | What ran | Result |
|---|---|---|
| 1. Rate-limit middleware | RED: `pnpm --filter @sse/api test -- rate-limit.test.ts` → `Cannot find module '../middleware/rate-limit'`. GREEN: same command → 5 passed. | PASS |
| 2. Request logger | RED: `... -- request-logger.test.ts` → `Cannot find module '../services/request-logger'`. GREEN: 1 passed (later expanded). | PASS |
| 3. Pino logger | `pnpm --filter @sse/api build` → tsc OK | PASS |
| 4. Metrics | RED: `... -- metrics.test.ts` → `Cannot find module '../services/metrics'`. GREEN: 1 passed (later expanded). | PASS |
| 6. Wiring | `pnpm --filter @sse/api build` + full suite | PASS |
| 7. Env docs | `.env.example` updated (`LOG_LEVEL`, `METRICS_TOKEN`, `RATE_LIMIT_*`, TRUST_PROXY note) | DONE |
| Review | `code-reviewer` + `security-reviewer` | findings resolved (see below) |

## Test specification

| # | Guarantee | Test file / case | Type | Result |
|---|---|---|---|---|
| 1 | Requests under the limit pass and expose `RateLimit-*` headers | `rate-limit.test.ts:allows requests under the limit…` | integration | PASS |
| 2 | Over-limit requests get `429 RATE_LIMITED` + `Retry-After` | `rate-limit.test.ts:rejects over-limit requests…` | integration | PASS |
| 3 | Bucket resets after `windowMs` | `rate-limit.test.ts:resets after the window elapses` | integration | PASS |
| 4 | Separate keys have independent buckets | `rate-limit.test.ts:keeps independent buckets per key` | integration | PASS |
| 5 | Default IP key + wall clock used when omitted | `rate-limit.test.ts:falls back to the client IP…` | integration | PASS |
| 6 | `skip()` exempts paths | `rate-limit.test.ts:skips exempt paths…` | integration | PASS |
| 7 | One structured log line per finished request, with requestId | `request-logger.test.ts:logs one structured line…` | unit/integration | PASS |
| 8 | Missing requestId logs `null` | `request-logger.test.ts:logs a null requestId…` | unit/integration | PASS |
| 9 | Falls back to `req.path` without `originalUrl`; strips query otherwise | `request-logger.test.ts:falls back to req.path…` | unit | PASS |
| 10 | `/metrics` serves Prometheus text with request counters/histogram | `metrics.test.ts:exposes Prometheus text…` | integration | PASS |
| 11 | Mounted routes labeled `/api/x`; 404s labeled `unmatched` | `metrics.test.ts:labels mounted routes…` | integration | PASS |
| 12 | `/metrics` open in dev/test without token | `metrics.test.ts:is open without a token…` | unit | PASS |
| 13 | `/metrics` 401 in production without token | `metrics.test.ts:is closed without a token in production` | unit | PASS |
| 14 | `/metrics` requires matching bearer token when configured | `metrics.test.ts:requires the matching bearer token…` | unit | PASS |

## Coverage

Command:
```bash
pnpm --filter @sse/api exec jest rate-limit.test.ts request-logger.test.ts metrics.test.ts \
  --coverage \
  --collectCoverageFrom="src/middleware/rate-limit.ts" \
  --collectCoverageFrom="src/services/request-logger.ts" \
  --collectCoverageFrom="src/services/metrics.ts" \
  --collectCoverageFrom="src/services/logger.ts"
```
Result: **Stmts 98.38% / Branch 86.36% / Funcs 91.66% / Lines 98.30%** — new code meets the ≥80% gate.

Full API suite after changes: **276 passed / 38 suites**, `tsc` build OK.

## Review resolution

| Finding | Severity | Resolution |
|---|---|---|
| metrics `route` always `unmatched` | reviewer HIGH | **Rejected as false positive.** `routeLabel()` runs inside `res.on('finish')`, after Express matched the route. `metrics.test.ts` proves `route="/ping"` with the middleware mounted before the route. |
| request logger logs router-relative path | reviewer HIGH | **Fixed.** Uses `(req.originalUrl || req.path).split('?')[0]` — full path, no query, covers fallback. |
| status label cardinality | reviewer HIGH | **Accepted as bounded, not unbounded.** `String(res.statusCode)` is finite (100–599); kept for alerting granularity. Documented as a deliberate trade-off. |
| TRUST_PROXY ↔ IP limiter coupling | security MEDIUM | **Documented.** `.env.example` warns that `TRUST_PROXY` must only trust the reverse proxy. Default (unset) is safe. |
| `/metrics` public when token unset | security MEDIUM | **Fixed.** `metricsAccessAllowed()` returns 401 in production without a token; dev/test stays open. |
| pino redaction misses `x-api-key`/`x-service-token` | security MEDIUM | **Fixed.** Added `x-api-key`, `x-service-token`, `x-mdm-token`, `x-scim-token` header paths. |
| prom-client deprecated | security LOW | **Deferred.** No CVE; tracked as a follow-up migration to `@prometheus-io/client`. |
| rate-limit store no hard cap | security LOW | **Accepted.** Bounded by unique IPs per window in a 5–20 person deployment; periodic prune present. |

## Known gaps / follow-ups

- Full `console` → `logger` replacement across the codebase is Stage D6; only startup + error handler are migrated here.
- AI per-user limits (capture 20/h, assistant 60/h) will mount `createRateLimiter` inside the AI router in Stage A2/B1.
- Replace `prom-client` with `@prometheus-io/client` before its EOL (tracked in roadmap).
