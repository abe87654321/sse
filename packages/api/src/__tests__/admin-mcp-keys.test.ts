jest.mock('@sse/db', () => {
  const mocks = {
    query: jest.fn(),
    txQuery: jest.fn(),
    withTransaction: jest.fn(),
  };
  const assignmentRepo = () => ({
    findDepartmentsForUser: jest.fn(async () => []),
    findApproverIdForDepartmentName: jest.fn(async () => null),
    findFallbackAdminId: jest.fn(async () => null),
    listAssignments: jest.fn(async () => []),
    replaceForUser: jest.fn(async () => {}),
  });
  return {
    __mocks: mocks,
    pool: { query: mocks.query },
    withTransaction: mocks.withTransaction,
    PgUserRepo: jest.fn().mockImplementation(() => ({
      findById: jest.fn(),
      findByPhone: jest.fn(),
    })),
    PgApprovalRuleRepo: jest.fn().mockImplementation(() => ({})),
    PgDepartmentRepo: jest.fn().mockImplementation(() => ({ list: jest.fn(async () => []) })),
    PgApproverAssignmentRepo: jest.fn().mockImplementation(assignmentRepo),
    ApproverConflictError: class ApproverConflictError extends Error {
      constructor(public readonly departmentIds: string[]) {
        super('conflict');
        this.name = 'ApproverConflictError';
      }
    },
  };
});

jest.mock('../services/notifications', () => ({ sendNotificationSafe: jest.fn() }));
jest.mock('../services/department-ontology', () => ({ syncDepartmentChange: jest.fn() }));
jest.mock('@sse/notifications', () => ({
  welcomeMessage: jest.fn(() => ({ type: 'welcome', title: 'w', body: 'w', channels: [] })),
}));

import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import * as db from '@sse/db';
import { hashMcpApiKey, signToken } from '@sse/auth';
import { adminRoutes } from '../routes/admin';
import { errorHandler } from '../middleware/error';

const mocks = (db as any).__mocks as {
  query: jest.Mock;
  txQuery: jest.Mock;
  withTransaction: jest.Mock;
};

const adminToken = signToken({ userId: 'admin-1', role: 'admin', department: 'admin-dept' });
const employeeToken = signToken({ userId: 'u-emp', role: 'employee', department: 'tech' });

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

async function request(method: string, path: string, body?: Record<string, unknown>, token = adminToken) {
  return fetch(`${url}${path}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const keyRow = {
  id: 'k1',
  name: 'CI Key',
  user_id: 'u1',
  user_name: 'Alice',
  user_role: 'employee',
  is_active: true,
  expires_at: null,
  last_used_at: null,
  revoked_at: null,
  created_at: '2026-11-29T00:00:00.000Z',
};

beforeAll(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const app = express();
  app.use(express.json());
  app.use('/admin', adminRoutes);
  app.use(errorHandler);
  ({ url, server } = await listen(app));
});

afterAll(async () => {
  jest.restoreAllMocks();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  process.env.AUDIT_EVENTS = '0';
  mocks.query.mockReset();
  mocks.txQuery.mockReset();
  mocks.withTransaction.mockReset();
  mocks.withTransaction.mockImplementation(async (_pool: any, fn: any) => fn({ query: mocks.txQuery }));
});

describe('GET /admin/mcp-keys', () => {
  it('lists keys without exposing the hash or plaintext', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [keyRow] });

    const response = await request('GET', '/admin/mcp-keys');

    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body).toEqual([expect.objectContaining({ id: 'k1', name: 'CI Key', status: 'active' })]);
    expect(JSON.stringify(body)).not.toContain('key_hash');
  });
});

describe('POST /admin/mcp-keys', () => {
  it('hashes the generated key and returns the plaintext once', async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: 'u1', name: 'Alice', role: 'employee', status: 'active' }] })
      .mockResolvedValueOnce({ rows: [{ ...keyRow }] });

    const response = await request('POST', '/admin/mcp-keys', { userId: 'u1', name: 'CI Key' });

    expect(response.status).toBe(201);
    const body = (await response.json()) as any;
    expect(body.key).toMatch(/^mcp_[0-9a-f]{48}$/);

    const insertCall = mocks.query.mock.calls[1];
    const params = insertCall[1];
    expect(params[0]).toBe(hashMcpApiKey(body.key));
    expect(params[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(params[0]).not.toBe(body.key);
  });

  it('rejects an unknown user', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    const response = await request('POST', '/admin/mcp-keys', { userId: 'missing' });

    expect(response.status).toBe(404);
  });

  it('is admin-only', async () => {
    const response = await request('GET', '/admin/mcp-keys', undefined, employeeToken);
    expect(response.status).toBe(403);
  });
});

describe('POST /admin/mcp-keys/:id/revoke', () => {
  it('marks the key revoked', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ id: 'k1' }] });

    const response = await request('POST', '/admin/mcp-keys/k1/revoke');

    expect(response.status).toBe(200);
    expect(String(mocks.query.mock.calls[0][0])).toContain('revoked_at = NOW()');
  });

  it('404s for a missing key', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });
    const response = await request('POST', '/admin/mcp-keys/nope/revoke');
    expect(response.status).toBe(404);
  });
});

describe('POST /admin/mcp-keys/:id/rotate', () => {
  it('revokes the old key and returns a fresh plaintext key', async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [{ id: 'k1', user_id: 'u1', name: 'CI Key', expires_at: null }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: 'u1', name: 'Alice', role: 'employee', status: 'active' }],
      });
    mocks.txQuery
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ rows: [{ ...keyRow, id: 'k2' }] });

    const response = await request('POST', '/admin/mcp-keys/k1/rotate');

    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.key).toMatch(/^mcp_/);
    expect(mocks.withTransaction).toHaveBeenCalledTimes(1);
    expect(mocks.txQuery).toHaveBeenCalledTimes(2);
    expect(String(mocks.txQuery.mock.calls[0][0])).toContain('revoked_at = NOW()');
    expect(String(mocks.txQuery.mock.calls[1][0])).toContain('INSERT INTO mcp_api_keys');
    expect(mocks.txQuery.mock.calls[1][1][0]).toBe(hashMcpApiKey(body.key));
  });
});

describe('PATCH /admin/mcp-keys/:id', () => {
  it('updates the name and returns the mapped key', async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: 'k1' }] })
      .mockResolvedValueOnce({ rows: [{ ...keyRow, name: 'Renamed' }] });

    const response = await request('PATCH', '/admin/mcp-keys/k1', { name: 'Renamed' });

    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.name).toBe('Renamed');
    const updateCall = mocks.query.mock.calls[0];
    expect(String(updateCall[0])).toContain('SET name = $1');
    expect(updateCall[1]).toEqual(['Renamed', 'k1']);
  });

  it('clears the expiry when expiresAt is null', async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: 'k1' }] })
      .mockResolvedValueOnce({ rows: [{ ...keyRow, expires_at: null }] });

    const response = await request('PATCH', '/admin/mcp-keys/k1', { expiresAt: null });

    expect(response.status).toBe(200);
    const updateCall = mocks.query.mock.calls[0];
    expect(String(updateCall[0])).toContain('SET expires_at = $1');
    expect(updateCall[1]).toEqual([null, 'k1']);
  });
});
