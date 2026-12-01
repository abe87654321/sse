jest.mock('../services/ai-engines', () => {
  const actual = jest.requireActual('../services/ai-engines');
  return {
    ...actual,
    loadAiConfig: jest.fn(() => ({
      fillEngine: { enabled: true, endpoint: 'http://x', model: 'm', apiKey: '', catalogs: {} },
      visionEngine: { enabled: false, endpoint: '', model: '', apiKey: '', catalogs: {} },
      ocrEngine: {
        enabled: true, provider: 'mineru', mineruEndpoint: 'https://mineru.net',
        mineruToken: 't', mineruTokenSource: 'saved', mineruTokenCleared: false,
        paddleEndpoint: '', visionEndpoint: '', visionModel: '', visionApiKey: '',
      },
    })),
    createFillProvider: jest.fn(() => ({ analyzeText: jest.fn() })),
    createVisionFillProvider: jest.fn(() => null),
    createOCREngine: jest.fn(() => ({ parseInvoice: jest.fn() })),
  };
});

jest.mock('../services/capture-catalog', () => ({
  loadCaptureCatalog: jest.fn(async () => ({
    categories: [{ id: 'c1', name: '交通', isActive: true }],
    aliases: [],
    promptCategories: [{ name: '交通', aliases: [] }],
  })),
}));

jest.mock('../services/ai-capture', () => ({
  ...jest.requireActual('../services/ai-capture'),
  runCapture: jest.fn(),
}));

jest.mock('@sse/db', () => {
  const actual = jest.requireActual('@sse/db');
  return {
    ...actual,
    PgAiRunRepo: jest.fn().mockImplementation(() => ({ record: jest.fn(async () => ({ id: 'run-1' })) })),
  };
});

import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { signToken } from '@sse/auth';
import { aiRoutes } from '../routes/ai';
import { errorHandler } from '../middleware/error';
import { runCapture } from '../services/ai-capture';

const mockedRunCapture = runCapture as jest.Mock;
const token = signToken({ userId: 'u1', role: 'employee', department: 'ops' });
let url: string;
let server: Server;

function listen(app: express.Express): Promise<{ url: string; server: Server }> {
  return new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => {
      const { port } = instance.address() as AddressInfo;
      resolve({ url: `http://127.0.0.1:${port}`, server: instance });
    });
  });
}

beforeAll(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const app = express();
  app.use(express.json());
  app.use('/ai', aiRoutes);
  app.use(errorHandler);
  ({ url, server } = await listen(app));
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  (console.error as jest.Mock).mockRestore();
});

beforeEach(() => {
  jest.clearAllMocks();
  process.env.AI_CAPTURE_V2 = 'true';
  mockedRunCapture.mockResolvedValue({
    runId: 'run-1',
    mode: 'text',
    items: [],
    warnings: [],
    engine: {},
    elapsedMs: 10,
  });
});

describe('POST /ai/capture', () => {
  it('returns 503 when the capture flag is off', async () => {
    process.env.AI_CAPTURE_V2 = 'false';
    const response = await fetch(`${url}/ai/capture`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'text', text: '打车 85' }),
    });
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'AI_CAPTURE_DISABLED' } });
  });

  it('runs a text capture for the authenticated user', async () => {
    const response = await fetch(`${url}/ai/capture`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'text', text: '打车 85' }),
    });

    expect(response.status).toBe(200);
    expect(mockedRunCapture).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', mode: 'text', text: '打车 85' }),
      expect.anything(),
    );
  });

  it('runs an image capture from a base64 body', async () => {
    const response = await fetch(`${url}/ai/capture`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'image', image: 'data:image/png;base64,abc' }),
    });
    expect(response.status).toBe(200);
    expect(mockedRunCapture).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'image', imageBase64: 'data:image/png;base64,abc' }),
      expect.anything(),
    );
  });

  it('rejects a capture without input', async () => {
    const response = await fetch(`${url}/ai/capture`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'text' }),
    });
    expect(response.status).toBe(400);
  });
});
