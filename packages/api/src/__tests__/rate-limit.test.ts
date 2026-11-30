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
    expect(first.headers.get('ratelimit-reset')).toBe('1060');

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

  it('falls back to the client IP and wall clock when generators are omitted', async () => {
    const defaultApp = express();
    defaultApp.set('trust proxy', true);
    defaultApp.use(createRateLimiter({ scope: 'defaults', limit: 1, windowMs: 60_000 }));
    defaultApp.get('/ping', (_req, res) => res.json({ ok: true }));
    const defaultServer = await listen(defaultApp);
    try {
      const first = await fetch(`${defaultServer.url}/ping`);
      expect(first.status).toBe(200);
      const second = await fetch(`${defaultServer.url}/ping`);
      expect(second.status).toBe(429);
    } finally {
      await close(defaultServer.server);
    }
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
