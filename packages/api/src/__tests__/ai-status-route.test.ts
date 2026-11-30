jest.mock('../services/ai-engines', () => {
  const actual = jest.requireActual('../services/ai-engines');
  return {
    ...actual,
    loadAiConfig: jest.fn(),
    createFillProvider: jest.fn(),
    createOCREngine: jest.fn(),
    getSmartFillEngine: jest.fn(),
    getSmartFillVisionEngine: jest.fn(),
  };
});

jest.mock('../services/ai-test-history', () => ({
  loadTestHistory: jest.fn(() => []),
}));

import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { signToken } from '@sse/auth';
import { aiRoutes } from '../routes/ai';
import { errorHandler } from '../middleware/error';
import { loadAiConfig } from '../services/ai-engines';
import { loadTestHistory } from '../services/ai-test-history';
import type { AiConfig } from '@sse/ai';

const mockedLoadAiConfig = loadAiConfig as jest.Mock;
const mockedLoadTestHistory = loadTestHistory as jest.Mock;

function config(): AiConfig {
  return {
    fillEngine: {
      endpoint: 'http://localhost:11434',
      apiKey: 'secret-fill',
      model: 'llama3.1:8b',
      enabled: true,
      catalogs: {},
    },
    visionEngine: {
      endpoint: '',
      apiKey: '',
      model: '',
      enabled: false,
      catalogs: {},
    },
    ocrEngine: {
      provider: 'mineru',
      mineruEndpoint: 'https://mineru.net',
      mineruToken: 'secret-mineru',
      mineruTokenSource: 'saved',
      mineruTokenCleared: false,
      paddleEndpoint: 'http://localhost:8899',
      visionEndpoint: 'http://localhost:11434',
      visionModel: 'glm-ocr',
      visionApiKey: '',
      enabled: true,
    },
  };
}

const employeeToken = signToken({ userId: 'emp-1', role: 'employee', department: 'ops' });
const adminToken = signToken({ userId: 'admin-1', role: 'admin', department: 'ops' });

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

function status(token: string) {
  return fetch(`${url}/ai/status`, {
    headers: { authorization: `Bearer ${token}` },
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
  mockedLoadAiConfig.mockReset();
  mockedLoadTestHistory.mockReset();
  mockedLoadTestHistory.mockReturnValue([]);
  mockedLoadAiConfig.mockReturnValue(config());
});

describe('GET /ai/status', () => {
  it('returns state and features without engine details for employees', async () => {
    const response = await status(employeeToken);

    expect(response.status).toBe(200);
    const body: any = await response.json();
    expect(body.engines.fill.state).toBe('ready');
    expect(body.engines.vision.state).toBe('disabled');
    expect(body.features).toEqual({
      captureText: true,
      captureImage: false,
      captureInvoice: true,
      assistant: false,
    });
    expect(body.engines.fill).not.toHaveProperty('endpoint');
    expect(body.engines.fill).not.toHaveProperty('model');
    expect(body.engines.ocr).not.toHaveProperty('provider');
    expect(JSON.stringify(body)).not.toContain('secret-fill');
    expect(JSON.stringify(body)).not.toContain('secret-mineru');
    expect(mockedLoadTestHistory).not.toHaveBeenCalled();
  });

  it('includes endpoint/model/provider details for admins', async () => {
    const response = await status(adminToken);

    expect(response.status).toBe(200);
    const body: any = await response.json();
    expect(body.engines.fill.endpoint).toBe('http://localhost:11434');
    expect(body.engines.fill.model).toBe('llama3.1:8b');
    expect(body.engines.ocr.provider).toBe('mineru');
    expect(mockedLoadTestHistory).toHaveBeenCalled();
    expect(JSON.stringify(body)).not.toContain('secret-fill');
    expect(JSON.stringify(body)).not.toContain('secret-mineru');
  });
});
