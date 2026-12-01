jest.mock('@sse/db', () => {
  const mocks = {
    query: jest.fn(),
    findById: jest.fn(),
    tombstoneDelete: jest.fn(),
    softDelete: jest.fn(),
  };
  return {
    __mocks: mocks,
    pool: { query: mocks.query },
    withTransaction: jest.fn(),
    PgUserRepo: jest.fn().mockImplementation(() => ({
      findById: mocks.findById,
      tombstoneDelete: mocks.tombstoneDelete,
      softDelete: mocks.softDelete,
    })),
    PgApprovalRuleRepo: jest.fn().mockImplementation(() => ({})),
    PgDepartmentRepo: jest.fn().mockImplementation(() => ({})),
    PgApproverAssignmentRepo: jest.fn().mockImplementation(() => ({
      findDepartmentsForUser: jest.fn(async () => []),
      findApproverIdForDepartmentName: jest.fn(async () => null),
      findFallbackAdminId: jest.fn(async () => null),
      listAssignments: jest.fn(async () => []),
      replaceForUser: jest.fn(async () => {}),
    })),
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
import { signToken } from '@sse/auth';
import { adminRoutes } from '../routes/admin';
import { errorHandler } from '../middleware/error';

const mocks = (db as any).__mocks as {
  query: jest.Mock;
  findById: jest.Mock;
  tombstoneDelete: jest.Mock;
  softDelete: jest.Mock;
};

const adminToken = signToken({ userId: 'admin-1', role: 'admin', department: '管理部' });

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
  app.use('/admin', adminRoutes);
  app.use(errorHandler);
  ({ url, server } = await listen(app));
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  (console.error as jest.Mock).mockRestore();
});

beforeEach(() => {
  jest.clearAllMocks();
  mocks.findById.mockResolvedValue({ id: 'u1', name: '张三', status: 'active' });
  mocks.tombstoneDelete.mockResolvedValue(undefined);
  mocks.softDelete.mockResolvedValue(undefined);
});

async function del(type: string) {
  return fetch(`${url}/admin/users/u1?type=${type}`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${adminToken}` },
  });
}

describe('DELETE /admin/users/:id tombstone', () => {
  it('tombstones on hard delete and keeps paid evidence', async () => {
    const response = await del('hard');
    const body = (await response.json()) as any;

    expect(response.status).toBe(200);
    expect(mocks.tombstoneDelete).toHaveBeenCalledWith('u1');
    expect(mocks.softDelete).not.toHaveBeenCalled();
    expect(body.message).toContain('保留');
  });

  it('treats legacy cascade as tombstone too', async () => {
    const response = await del('cascade');
    expect(response.status).toBe(200);
    expect(mocks.tombstoneDelete).toHaveBeenCalledWith('u1');
  });

  it('still supports soft delete', async () => {
    const response = await del('soft');
    expect(response.status).toBe(200);
    expect(mocks.softDelete).toHaveBeenCalledWith('u1');
    expect(mocks.tombstoneDelete).not.toHaveBeenCalled();
  });

  it('returns 404 for a missing user', async () => {
    mocks.findById.mockResolvedValue(null);
    const response = await del('hard');
    expect(response.status).toBe(404);
    expect(mocks.tombstoneDelete).not.toHaveBeenCalled();
  });
});
