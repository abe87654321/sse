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

jest.mock('@sse/db', () => {
  const actual = jest.requireActual('@sse/db');
  return {
    ...actual,
    PgAiRunRepo: jest.fn(),
    PgCategoryAliasRepo: jest.fn(),
  };
});

import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { signToken } from '@sse/auth';
import { aiRoutes } from '../routes/ai';
import { errorHandler } from '../middleware/error';
import { PgAiRunRepo, PgCategoryAliasRepo } from '@sse/db';

const mockRunRepo = { findById: jest.fn(), recordFeedback: jest.fn() };
const mockAliasRepo = { learnAlias: jest.fn() };

const token = signToken({ userId: 'user-1', role: 'employee', department: 'ops' });
const otherToken = signToken({ userId: 'user-2', role: 'employee', department: 'ops' });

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

function feedback(authToken: string, body: unknown) {
  return fetch(`${url}/ai/runs/run-1/feedback`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${authToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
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
  (PgAiRunRepo as unknown as jest.Mock).mockImplementation(() => mockRunRepo);
  (PgCategoryAliasRepo as unknown as jest.Mock).mockImplementation(() => mockAliasRepo);
  mockRunRepo.findById.mockReset();
  mockRunRepo.recordFeedback.mockReset();
  mockAliasRepo.learnAlias.mockReset();
  mockRunRepo.recordFeedback.mockResolvedValue({ id: 'fb-1' });
});

describe('POST /ai/runs/:id/feedback', () => {
  it('records feedback and learns a category alias', async () => {
    mockRunRepo.findById.mockResolvedValue({ id: 'run-1', userId: 'user-1' });

    const response = await feedback(token, {
      itemIndex: 0,
      field: 'category',
      suggested: '办公用品',
      accepted: '招待',
    });

    expect(response.status).toBe(201);
    expect(mockRunRepo.recordFeedback).toHaveBeenCalledWith(
      expect.objectContaining({ runId: 'run-1', userId: 'user-1', field: 'category' }),
    );
    expect(mockAliasRepo.learnAlias).toHaveBeenCalledWith('招待', '办公用品');
  });

  it('rejects feedback for another user\'s run', async () => {
    mockRunRepo.findById.mockResolvedValue({ id: 'run-1', userId: 'user-1' });

    const response = await feedback(otherToken, {
      itemIndex: 0,
      field: 'amount',
      suggested: '10',
      accepted: '12',
    });

    expect(response.status).toBe(403);
  });

  it('rejects an unknown feedback field', async () => {
    const response = await feedback(token, { itemIndex: 0, field: 'nope' });
    expect(response.status).toBe(400);
  });
});
