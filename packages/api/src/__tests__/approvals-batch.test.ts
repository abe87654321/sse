const mockQuery = jest.fn();
const mockFindReport = jest.fn();
const mockFindRecords = jest.fn();
const mockUpdateResult = jest.fn();
const mockUpdateStatus = jest.fn();
const mockSnapshotCapture = jest.fn();

jest.mock('../services/notifications', () => ({ sendNotificationSafe: jest.fn() }));

jest.mock('@sse/db', () => ({
  pool: { query: (...args: any[]) => mockQuery(...args) },
  withTransaction: jest.fn(async (_pool: any, fn: any) =>
    fn({ query: (...args: any[]) => mockQuery(...args) })
  ),
  PgApprovalRecordRepo: jest.fn().mockImplementation(() => ({
    findByReportId: mockFindRecords,
    updateResult: mockUpdateResult,
  })),
  PgExpenseRepo: jest.fn().mockImplementation(() => ({
    findById: mockFindReport,
    updateStatus: mockUpdateStatus,
  })),
  PgApprovalRuleRepo: jest.fn().mockImplementation(() => ({ findActive: jest.fn(async () => []) })),
  PgApproverAssignmentRepo: jest.fn().mockImplementation(() => ({
    findApproverIdForDepartmentName: jest.fn(async () => null),
    findFallbackAdminId: jest.fn(async () => null),
    findDepartmentsForUser: jest.fn(async () => []),
  })),
  PgUserRepo: jest.fn().mockImplementation(() => ({
    findById: jest.fn(async () => ({ department: '技术部' })),
  })),
  PgReportSnapshotRepo: jest.fn().mockImplementation(() => ({ capture: mockSnapshotCapture })),
  PgInvoiceRepo: jest.fn().mockImplementation(() => ({})),
  PgVerificationHistoryRepo: jest.fn().mockImplementation(() => ({})),
}));

import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { signToken } from '@sse/auth';
import { approvalRoutes } from '../routes/approvals';
import { errorHandler } from '../middleware/error';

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
  app.use('/approvals', approvalRoutes);
  app.use(errorHandler);
  ({ url, server } = await listen(app));
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  (console.error as jest.Mock).mockRestore();
});

const originalFlag = process.env.APPROVAL_BATCH;

beforeEach(() => {
  jest.clearAllMocks();
  process.env.APPROVAL_BATCH = 'true';
  mockFindReport.mockImplementation(async (id: string) => ({
    id, userId: 'owner-1', totalAmount: 100, serialNo: `RE-${id}`, title: 't', status: 'pending',
  }));
  mockFindRecords.mockImplementation(async (id: string) =>
    id === 'bad1'
      ? []
      : [{ id: `rec-${id}`, reportId: id, step: 1, approverId: 'u-1', result: 'pending' }]
  );
  mockSnapshotCapture.mockResolvedValue({ id: 'snap' });
  mockQuery.mockReset();
  mockQuery.mockImplementation(async (sql: string, params: any[]) => {
    if (sql.includes('FILTER (')) return { rows: [] };
    if (sql.includes('submitted_count')) {
      return { rows: [
        { user_id: 'u-green', submitted_count: '3' },
        { user_id: 'u-red', submitted_count: '3' },
      ] };
    }
    if (sql.includes('ORDER BY ar.step') && sql.includes('ar.result')) {
      const id = params[0];
      if (id === 'bad1') return { rows: [] };
      return { rows: [{
        report_id: id,
        step_started_at: new Date().toISOString(),
        user_id: id === 'red1' ? 'u-red' : 'u-green',
        total_amount: id === 'red1' ? '6000' : '100',
      }] };
    }
    if (sql.includes('SELECT ei.report_id')) {
      return { rows: [{ report_id: params[0][0], verification_status: 'pass', verification_result: { checks: [] } }] };
    }
    if (sql.includes('SELECT 1') && sql.includes('FROM invoices')) return { rows: [] };
    if (sql.includes('SELECT category_id FROM expense_items')) return { rows: [{ category_id: 'c1' }] };
    return { rows: [] };
  });
});

afterAll(() => {
  if (originalFlag === undefined) delete process.env.APPROVAL_BATCH;
  else process.env.APPROVAL_BATCH = originalFlag;
});

function token() {
  return signToken({ userId: 'u-1', role: 'dept_approver', department: '技术部' });
}

async function postBatch(body: any) {
  return fetch(`${url}/approvals/batch`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /approvals/batch', () => {
  it('is disabled unless APPROVAL_BATCH=true', async () => {
    process.env.APPROVAL_BATCH = 'false';
    const response = await postBatch({ action: 'approve', ids: ['green1'] });
    expect(response.status).toBe(503);
    const body = (await response.json()) as any;
    expect(body.error.code).toBe('APPROVAL_BATCH_DISABLED');
  });

  it('requires a comment for batch reject', async () => {
    const response = await postBatch({ action: 'reject', ids: ['green1'] });
    expect(response.status).toBe(400);
  });

  it('returns per-item results, skipping red items and surfacing failures', async () => {
    const response = await postBatch({ action: 'approve', ids: ['red1', 'green1', 'bad1'] });
    const body = (await response.json()) as any;

    expect(response.status).toBe(200);
    expect(body.results).toHaveLength(3);

    const byId = Object.fromEntries(body.results.map((r: any) => [r.id, r]));
    expect(byId.red1).toMatchObject({ ok: false, code: 'RISK_RED_SKIPPED' });
    expect(byId.green1).toMatchObject({ ok: true });
    expect(byId.bad1).toMatchObject({ ok: false, code: 'INVALID_PARAMS' });

    const okCount = body.results.filter((r: any) => r.ok).length;
    expect(okCount).toBe(1);
  });
});
