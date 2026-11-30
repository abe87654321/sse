# Stage A1: Platform Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the API a reusable rate limiter, structured request/error logging, and a Prometheus `/metrics` endpoint, so later AI/approval phases have a shared observability and throttling foundation.

**Architecture:** Three small, independently testable modules under `packages/api/src` (`middleware/rate-limit.ts`, `services/logger.ts`, `services/metrics.ts`), reused by `index.ts`. The rate limiter wraps the existing `@sse/auth` fixed-window primitives; logging uses `pino`; metrics use `prom-client`. No database changes in this plan.

**Tech Stack:** TypeScript, Express 4, Jest + ts-jest, pino, prom-client, existing `@sse/auth` rate-limit utilities.

---

## File Structure

- Create: `packages/api/src/middleware/rate-limit.ts` — reusable limiter middleware factory.
- Create: `packages/api/src/services/request-logger.ts` — request logging middleware factory (testable with an injected logger).
- Create: `packages/api/src/services/logger.ts` — pino instance + default request logger.
- Create: `packages/api/src/services/metrics.ts` — prom-client registry, middleware, handler.
- Modify: `packages/api/src/index.ts` — wire request logger, metrics, global limiter, `/metrics`.
- Modify: `packages/api/src/middleware/error.ts` — structured error logging.
- Modify: `packages/api/package.json` — add `pino`, `prom-client` (via pnpm).
- Modify: `.env.example` — document new env vars.
- Test: `packages/api/src/__tests__/rate-limit.test.ts`, `request-logger.test.ts`, `metrics.test.ts`.

---

### Task 0: Add dependencies

**Files:**
- Modify: `packages/api/package.json`, `pnpm-lock.yaml` (generated)

- [ ] **Step 1: Install pino and prom-client into the api package**

Run:
```bash
pnpm --filter @sse/api add pino prom-client
```
Expected: `packages/api/package.json` gains `"pino"` and `"prom-client"` under `dependencies`; `pnpm-lock.yaml` updates; exit code 0.

- [ ] **Step 2: Commit**

```bash
git add packages/api/package.json pnpm-lock.yaml
git commit -m "chore(api): add pino and prom-client"
```

---

### Task 1: Reusable rate-limit middleware

**Files:**
- Create: `packages/api/src/middleware/rate-limit.ts`
- Test: `packages/api/src/__tests__/rate-limit.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/api/src/__tests__/rate-limit.test.ts`:
```typescript
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { createRateLimiter } from '../middleware/rate-limit';
import { errorHandler } from '../middleware/error';

function listen(app: express.Express): Promise<{ url: string; server: Server }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({ url: `http://127.0.0.1:${port}`, server });
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe('createRateLimiter', () => {
  const clock = { t: 1_000_000 };
  let url: string;
  let server: Server;

  beforeEach(async () => {
    clock.t = 1_000_000;
    const app = express();
    app.set('trust proxy', true);
    app.use(
      createRateLimiter({
        scope: 'test',
        limit: 2,
        windowMs: 60_000,
        now: () => clock.t,
        keyGenerator: (req) => String(req.headers['x-test-key'] || 'anon'),
      }),
    );
    app.get('/ping', (_req, res) => res.json({ ok: true }));
    app.use(errorHandler);
    ({ url, server } = await listen(app));
  });

  afterEach(async () => {
    await close(server);
  });

  it('allows requests under the limit and exposes rate-limit headers', async () => {
    const first = await fetch(`${url}/ping`, { headers: { 'x-test-key': 'a' } });
    expect(first.status).toBe(200);
    expect(first.headers.get('ratelimit-limit')).toBe('2');
    expect(first.headers.get('ratelimit-remaining')).toBe('1');
    expect(first.headers.get('ratelimit-reset')).toBe('1030');

    const second = await fetch(`${url}/ping`, { headers: { 'x-test-key': 'a' } });
    expect(second.status).toBe(200);
    expect(second.headers.get('ratelimit-remaining')).toBe('0');
  });

  it('rejects over-limit requests with 429 RATE_LIMITED and Retry-After', async () => {
    await fetch(`${url}/ping`, { headers: { 'x-test-key': 'b' } });
    await fetch(`${url}/ping`, { headers: { 'x-test-key': 'b' } });
    const blocked = await fetch(`${url}/ping`, { headers: { 'x-test-key': 'b' } });

    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('60');
    await expect(blocked.json()).resolves.toMatchObject({
      error: { code: 'RATE_LIMITED' },
    });
  });

  it('resets after the window elapses', async () => {
    await fetch(`${url}/ping`, { headers: { 'x-test-key': 'c' } });
    await fetch(`${url}/ping`, { headers: { 'x-test-key': 'c' } });
    const blocked = await fetch(`${url}/ping`, { headers: { 'x-test-key': 'c' } });
    expect(blocked.status).toBe(429);

    clock.t += 60_000;
    const allowed = await fetch(`${url}/ping`, { headers: { 'x-test-key': 'c' } });
    expect(allowed.status).toBe(200);
  });

  it('keeps independent buckets per key', async () => {
    await fetch(`${url}/ping`, { headers: { 'x-test-key': 'd' } });
    await fetch(`${url}/ping`, { headers: { 'x-test-key': 'd' } });
    const otherKey = await fetch(`${url}/ping`, { headers: { 'x-test-key': 'e' } });
    expect(otherKey.status).toBe(200);
  });

  it('skips exempt paths when skip() returns true', async () => {
    const skipApp = express();
    skipApp.use(
      createRateLimiter({
        scope: 'skip',
        limit: 1,
        windowMs: 60_000,
        skip: (req) => req.path === '/health',
      }),
    );
    skipApp.get('/health', (_req, res) => res.json({ ok: true }));
    const skipServer = await listen(skipApp);
    try {
      for (let i = 0; i < 3; i += 1) {
        const response = await fetch(`${skipServer.url}/health`);
        expect(response.status).toBe(200);
      }
    } finally {
      await close(skipServer.server);
    }
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/api test -- rate-limit.test.ts
```
Expected: FAIL with `Cannot find module '../middleware/rate-limit'`.

- [ ] **Step 3: Write the implementation**

Create `packages/api/src/middleware/rate-limit.ts`:
```typescript
import type { NextFunction, Request, Response } from 'express';
import { checkRateLimit, pruneRateLimitStore } from '@sse/auth';
import type { RateLimitWindow } from '@sse/auth';
import { AppError } from './error';

export interface RateLimiterOptions {
  scope: string;
  limit: number;
  windowMs: number;
  keyGenerator?: (req: Request) => string;
  skip?: (req: Request) => boolean;
  store?: Map<string, RateLimitWindow>;
  now?: () => number;
}

export function createRateLimiter(options: RateLimiterOptions) {
  const store = options.store ?? new Map<string, RateLimitWindow>();
  const keyGenerator = options.keyGenerator ?? ((req: Request) => req.ip || 'unknown');
  const now = options.now ?? Date.now;

  const pruneTimer = setInterval(
    () => pruneRateLimitStore(store, now()),
    Math.max(options.windowMs, 60_000),
  );
  pruneTimer.unref?.();

  return function rateLimiter(req: Request, res: Response, next: NextFunction): void {
    if (options.skip?.(req)) {
      next();
      return;
    }

    const current = now();
    const result = checkRateLimit(store, `${options.scope}:${keyGenerator(req)}`, {
      limit: options.limit,
      windowMs: options.windowMs,
      now: current,
    });

    res.setHeader('RateLimit-Limit', String(options.limit));
    res.setHeader('RateLimit-Remaining', String(result.remaining));
    res.setHeader('RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)));

    if (!result.allowed) {
      const retryAfter = Math.max(1, Math.ceil((result.resetAt - current) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      next(new AppError(429, 'RATE_LIMITED', '请求过于频繁，请稍后重试'));
      return;
    }

    next();
  };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/api test -- rate-limit.test.ts
```
Expected: PASS — 5 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/middleware/rate-limit.ts packages/api/src/__tests__/rate-limit.test.ts
git commit -m "feat(api): add reusable rate-limit middleware"
```

---

### Task 2: Request logging middleware

**Files:**
- Create: `packages/api/src/services/request-logger.ts`
- Test: `packages/api/src/__tests__/request-logger.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/api/src/__tests__/request-logger.test.ts`:
```typescript
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import type { Logger } from 'pino';
import { createRequestLogger } from '../services/request-logger';

function listen(app: express.Express): Promise<{ url: string; server: Server }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({ url: `http://127.0.0.1:${port}`, server });
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe('createRequestLogger', () => {
  it('logs one structured line per finished request with requestId', async () => {
    const info = jest.fn();
    const fakeLogger = { info } as unknown as Logger;

    const app = express();
    app.use((req, _res, next) => {
      (req as unknown as { requestId?: string }).requestId = 'req-123';
      next();
    });
    app.use(createRequestLogger(fakeLogger));
    app.get('/thing', (_req, res) => res.json({ ok: true }));
    const { url, server } = await listen(app);
    try {
      const response = await fetch(`${url}/thing`);
      expect(response.status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(info).toHaveBeenCalledTimes(1);
      const [fields, message] = info.mock.calls[0];
      expect(message).toBe('http_request');
      expect(fields).toMatchObject({
        requestId: 'req-123',
        method: 'GET',
        path: '/thing',
        status: 200,
      });
      expect(typeof fields.durationMs).toBe('number');
    } finally {
      await close(server);
    }
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/api test -- request-logger.test.ts
```
Expected: FAIL with `Cannot find module '../services/request-logger'`.

- [ ] **Step 3: Write the implementation**

Create `packages/api/src/services/request-logger.ts`:
```typescript
import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';

export function createRequestLogger(base: Logger) {
  return function requestLogger(req: Request, res: Response, next: NextFunction): void {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
      const requestId =
        (req as Request & { requestId?: string }).requestId ?? null;
      base.info(
        {
          requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
        },
        'http_request',
      );
    });
    next();
  };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/api test -- request-logger.test.ts
```
Expected: PASS — 1 test.

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/services/request-logger.ts packages/api/src/__tests__/request-logger.test.ts
git commit -m "feat(api): add structured request logging middleware"
```

---

### Task 3: Pino logger instance

**Files:**
- Create: `packages/api/src/services/logger.ts`

- [ ] **Step 1: Write the implementation**

Create `packages/api/src/services/logger.ts`:
```typescript
import pino from 'pino';
import { createRequestLogger } from './request-logger';

const defaultLevel = process.env.NODE_ENV === 'test' ? 'silent' : 'info';

export const logger = pino({
  level: process.env.LOG_LEVEL || defaultLevel,
  base: { service: 'sse-api' },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      '*.password',
      '*.token',
      '*.apiKey',
      '*.mineruToken',
    ],
    censor: '[REDACTED]',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

export const requestLogger = createRequestLogger(logger);
```

- [ ] **Step 2: Type-check the new module**

Run:
```bash
pnpm --filter @sse/api build
```
Expected: build succeeds (no TypeScript errors).

- [ ] **Step 3: Commit**

```bash
git add packages/api/src/services/logger.ts
git commit -m "feat(api): add pino logger instance"
```

---

### Task 4: Prometheus metrics

**Files:**
- Create: `packages/api/src/services/metrics.ts`
- Test: `packages/api/src/__tests__/metrics.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/api/src/__tests__/metrics.test.ts`:
```typescript
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { metricsHandler, metricsMiddleware } from '../services/metrics';

function listen(app: express.Express): Promise<{ url: string; server: Server }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({ url: `http://127.0.0.1:${port}`, server });
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe('metrics', () => {
  it('exposes Prometheus text with request counters', async () => {
    const app = express();
    app.use(metricsMiddleware);
    app.get('/ping', (_req, res) => res.json({ ok: true }));
    app.get('/metrics', metricsHandler);
    const { url, server } = await listen(app);
    try {
      await fetch(`${url}/ping`);
      await new Promise((resolve) => setTimeout(resolve, 20));

      const response = await fetch(`${url}/metrics`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/plain');
      const body = await response.text();
      expect(body).toContain('sse_http_requests_total');
      expect(body).toContain('sse_http_request_duration_seconds');
      expect(body).toMatch(/sse_http_requests_total\{[^}]*route="\/ping"/);
    } finally {
      await close(server);
    }
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/api test -- metrics.test.ts
```
Expected: FAIL with `Cannot find module '../services/metrics'`.

- [ ] **Step 3: Write the implementation**

Create `packages/api/src/services/metrics.ts`:
```typescript
import type { NextFunction, Request, Response } from 'express';
import { collectDefaultMetrics, Counter, Histogram, Registry } from 'prom-client';

export const registry = new Registry();
collectDefaultMetrics({ register: registry });

const httpRequestsTotal = new Counter({
  name: 'sse_http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status'],
  registers: [registry],
});

const httpRequestDuration = new Histogram({
  name: 'sse_http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

function routeLabel(req: Request): string {
  const path = req.route?.path;
  if (!path) return 'unmatched';
  return `${req.baseUrl ?? ''}${path}` || 'unmatched';
}

export function metricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const labels = {
      method: req.method,
      route: routeLabel(req),
      status: String(res.statusCode),
    };
    httpRequestsTotal.inc(labels);
    httpRequestDuration.observe(labels, Number(process.hrtime.bigint() - start) / 1e9);
  });
  next();
}

export async function metricsHandler(_req: Request, res: Response): Promise<void> {
  res.setHeader('Content-Type', registry.contentType);
  res.send(await registry.metrics());
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/api test -- metrics.test.ts
```
Expected: PASS — 1 test.

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/services/metrics.ts packages/api/src/__tests__/metrics.test.ts
git commit -m "feat(api): add Prometheus metrics endpoint"
```

---

### Task 5: Try to keep `/metrics` response type stable across prom-client versions

**Files:**
- Modify: `packages/api/src/services/metrics.ts`

- [ ] **Step 1: Verify the installed prom-client `metrics()` signature**

Run:
```bash
node -e "const p=require('./packages/api/node_modules/prom-client'); const r=new p.Registry(); console.log(typeof r.metrics(), r.contentType)"
```
Expected: prints `object text/plain...` (Promise) or `string text/plain...` (sync). Both are handled by `await` in the implementation. No code change unless `contentType` is missing.

- [ ] **Step 2: If `metrics()` printed `string`, keep `await`**

No change required — `await` on a string returns the string. Only add a cast if TypeScript complains during `pnpm --filter @sse/api build`.

- [ ] **Step 3: Commit only if a change was needed**

```bash
git add packages/api/src/services/metrics.ts
git commit -m "fix(api): normalize prom-client metrics response"
```
(If no change was needed, skip this commit.)

---

### Task 6: Wire middleware, `/metrics`, and global limiter into the API

**Files:**
- Modify: `packages/api/src/index.ts`
- Modify: `packages/api/src/middleware/error.ts`

- [ ] **Step 1: Add imports and logging/metrics middleware to `index.ts`**

In `packages/api/src/index.ts`, add these imports after the existing service imports:
```typescript
import { logger, requestLogger } from './services/logger';
import { metricsHandler, metricsMiddleware } from './services/metrics';
import { createRateLimiter } from './middleware/rate-limit';
```

Replace:
```typescript
app.use(attachRequestId);
app.use(auditMutations);
```
with:
```typescript
app.use(attachRequestId);
app.use(requestLogger);
app.use(metricsMiddleware);
app.use(auditMutations);

if (process.env.RATE_LIMIT_ENABLED !== 'false') {
  app.use(
    createRateLimiter({
      scope: 'global',
      limit: Number(process.env.RATE_LIMIT_GLOBAL_MAX) || 600,
      windowMs: Number(process.env.RATE_LIMIT_GLOBAL_WINDOW_MS) || 60_000,
      keyGenerator: (req) => req.ip || 'unknown',
      skip: (req) => ['/health', '/healthz', '/metrics'].includes(req.path),
    }),
  );
}
```

- [ ] **Step 2: Add the `/metrics` route with optional bearer token**

In `packages/api/src/index.ts`, immediately before `app.get('/health', healthHandler);`, insert:
```typescript
app.get('/metrics', (req, res, next) => {
  const token = process.env.METRICS_TOKEN;
  if (token && req.headers.authorization !== `Bearer ${token}`) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: '未授权' } });
    return;
  }
  metricsHandler(req, res).catch(next);
});
```

- [ ] **Step 3: Replace the startup log with structured logging**

In `packages/api/src/index.ts`, replace:
```typescript
  console.log(`[SSE API] 服务启动成功，端口: ${PORT}`);
```
with:
```typescript
  logger.info({ port: PORT }, 'sse_api_started');
```

- [ ] **Step 4: Switch the error handler to structured logging**

In `packages/api/src/middleware/error.ts`, add the import at the top:
```typescript
import { logger } from '../services/logger';
```
Replace:
```typescript
  console.error('[API Error]', err.message, err.stack);
```
with:
```typescript
  logger.error({ err }, 'api_error');
```

- [ ] **Step 5: Build and run the full API test suite**

Run:
```bash
pnpm --filter @sse/api build
pnpm --filter @sse/api test
```
Expected: build succeeds; all existing API tests still pass (previously 262+ passing).

- [ ] **Step 6: Commit**

```bash
git add packages/api/src/index.ts packages/api/src/middleware/error.ts
git commit -m "feat(api): wire request logging, metrics, and global rate limiting"
```

---

### Task 7: Document new environment variables

**Files:**
- Modify: `.env.example`

- [ ] **Step 1: Append the new variables**

Append to `.env.example`:
```dotenv

# --- Logging / metrics / rate limiting ---
# pino log level: trace|debug|info|warn|error|silent
LOG_LEVEL=info
# Optional bearer token required by GET /metrics. Empty = no auth.
METRICS_TOKEN=
# Master switch for the global IP rate limiter.
RATE_LIMIT_ENABLED=true
# Global limit per client IP per window.
RATE_LIMIT_GLOBAL_MAX=600
RATE_LIMIT_GLOBAL_WINDOW_MS=60000
```

- [ ] **Step 2: Commit**

```bash
git add .env.example
git commit -m "docs(env): document logging, metrics, and rate-limit settings"
```

---

## Self-Review

**Spec coverage (Stage A1 scope):**
- P2-16 通用限流 → Task 1 + Task 6 (global limiter, configurable). AI per-user limits deferred to Stage A2/B1 where the endpoints exist.
- P2-17 结构化日志 → Task 2 + Task 3 + Task 6 (request logger + error handler).
- P2-17 指标 → Task 4 + Task 6 (`/metrics`, request counters/histogram, optional token).
- No DB/migration changes in this plan; `ai_runs` retention lives in Stage B2 as documented in the roadmap.

**Placeholder scan:** No TBD/TODO/"similar to"; all code blocks are complete.

**Type consistency:** `createRequestLogger`/`requestLogger`, `metricsMiddleware`/`metricsHandler`, `createRateLimiter` names are consistent across tasks and `index.ts` wiring.

**Known follow-ups (not in this plan):**
- `metricsMiddleware` must run before routes; it is registered right after `requestLogger` in `index.ts`.
- `getRequestId` lives in `services/audit.ts`; request-logger reads `req.requestId` directly to avoid importing the DB-backed audit module.
- Full console→logger replacement across the codebase is Stage D6.
