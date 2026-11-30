import express from 'express';
import type { Request } from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { metricsAccessAllowed, metricsHandler, metricsMiddleware } from '../services/metrics';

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

  it('labels mounted routes with their base path and unmatched 404s explicitly', async () => {
    const app = express();
    app.use(metricsMiddleware);
    const sub = express.Router();
    sub.get('/x', (_req, res) => res.json({ ok: true }));
    app.use('/api', sub);
    app.get('/metrics', metricsHandler);
    const { url, server } = await listen(app);
    try {
      await fetch(`${url}/nope`);
      await fetch(`${url}/api/x`);
      await new Promise((resolve) => setTimeout(resolve, 20));

      const body = await (await fetch(`${url}/metrics`)).text();
      expect(body).toMatch(/sse_http_requests_total\{[^}]*route="\/api\/x"/);
      expect(body).toMatch(/sse_http_requests_total\{[^}]*route="unmatched"/);
    } finally {
      await close(server);
    }
  });
});

describe('metricsAccessAllowed', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalToken = process.env.METRICS_TOKEN;

  afterEach(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalToken === undefined) delete process.env.METRICS_TOKEN;
    else process.env.METRICS_TOKEN = originalToken;
  });

  const req = (authorization?: string): Request =>
    ({ headers: authorization ? { authorization } : {} } as unknown as Request);

  it('is open without a token outside production', () => {
    process.env.NODE_ENV = 'test';
    delete process.env.METRICS_TOKEN;
    expect(metricsAccessAllowed(req())).toBe(true);
  });

  it('is closed without a token in production', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.METRICS_TOKEN;
    expect(metricsAccessAllowed(req())).toBe(false);
  });

  it('requires the matching bearer token when configured', () => {
    process.env.METRICS_TOKEN = 's3cret';
    expect(metricsAccessAllowed(req('Bearer wrong'))).toBe(false);
    expect(metricsAccessAllowed(req())).toBe(false);
    expect(metricsAccessAllowed(req('Bearer s3cret'))).toBe(true);
  });
});
