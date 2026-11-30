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

  it('logs a null requestId when none was attached', async () => {
    const info = jest.fn();
    const fakeLogger = { info } as unknown as Logger;

    const app = express();
    app.use(createRequestLogger(fakeLogger));
    app.get('/plain', (_req, res) => res.json({ ok: true }));
    const { url, server } = await listen(app);
    try {
      await fetch(`${url}/plain`);
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(info).toHaveBeenCalledTimes(1);
      const [fields] = info.mock.calls[0];
      expect(fields.requestId).toBeNull();
    } finally {
      await close(server);
    }
  });

  it('falls back to req.path when originalUrl is absent', () => {
    const info = jest.fn();
    const fakeLogger = { info } as unknown as Logger;
    const listeners: Array<() => void> = [];
    const middleware = createRequestLogger(fakeLogger);

    const req = {
      method: 'GET',
      path: '/raw',
      originalUrl: undefined,
    } as unknown as Parameters<typeof middleware>[0];
    const res = {
      statusCode: 204,
      on: (event: string, cb: () => void) => {
        if (event === 'finish') listeners.push(cb);
      },
    } as unknown as Parameters<typeof middleware>[1];
    const next = jest.fn();

    middleware(req, res, next);
    expect(next).toHaveBeenCalled();
    listeners.forEach((cb) => cb());

    const [fields] = info.mock.calls[0];
    expect(fields.path).toBe('/raw');
    expect(fields.status).toBe(204);
    expect(fields.requestId).toBeNull();
  });
});
