const mockQuery = jest.fn();
const mockFindReport = jest.fn();
const mockFindRecords = jest.fn();
const mockUpdateResult = jest.fn();
const mockUpdateStatus = jest.fn();
const mockSnapshotCapture = jest.fn();
const mockRunVerification = jest.fn();

jest.mock('../services/report-verifier', () => ({
  runReportVerification: (...args: any[]) => mockRunVerification(...args),
}));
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

function summary(status: string, checks: any[] = []) {
  return {
    status,
    checkedAt: '2026-12-01T00:00:00.000Z',
    summary: '',
    counts: { total: checks.length ? 1 : 0, pass: 0, warning: 0, unverified: 0, pending: 0 },
    checks: [],
    invoices: checks.length
      ? [{ invoiceId: 'i1', itemId: 'it1', fileName: 'a.pdf', status, checks, duplicates: [] }]
      : [],
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockReset();
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes('SELECT 1') && sql.includes('FROM invoices')) return { rows: [{ ok: 1 }] };
    if (sql.includes('SELECT category_id FROM expense_items')) return { rows: [{ category_id: 'c1' }] };
    return { rows: [] };
  });
  mockFindReport.mockResolvedValue({
    id: 'r1',
    userId: 'owner-1',
    serialNo: 'RE-1',
    title: '差旅',
    totalAmount: 600,
    status: 'pending',
  });
  mockFindRecords.mockResolvedValue([
    { id: 'rec1', reportId: 'r1', step: 1, approverId: 'u-1', result: 'pending' },
  ]);
  mockRunVerification.mockResolvedValue(summary('pass'));
});

async function approve(body: any = {}) {
  const token = signToken({ userId: 'u-1', role: 'dept_approver', department: '技术部' });
  return fetch(`${url}/approvals/r1/approve`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /approvals/:id/approve verification gate', () => {
  it('blocks approval on blocking diffs with a 409 carrying the checks', async () => {
    mockRunVerification.mockResolvedValue(
      summary('warning', [
        { key: 'item_amount', label: '发票金额与明细一致', ok: false, severity: 'error', expected: 580, actual: 600 },
      ])
    );

    const response = await approve({});
    const body = (await response.json()) as any;

    expect(response.status).toBe(409);
    expect(body.error.code).toBe('VERIFICATION_BLOCKED');
    expect(body.error.details.checks[0]).toMatchObject({ key: 'item_amount', expected: 580, actual: 600 });
  });

  it('requires acknowledgement for warnings', async () => {
    mockRunVerification.mockResolvedValue(
      summary('warning', [
        { key: 'invoice_no', label: '发票号码', ok: false, severity: 'warning' },
      ])
    );

    const response = await approve({});
    const body = (await response.json()) as any;

    expect(response.status).toBe(409);
    expect(body.error.code).toBe('VERIFICATION_ACK_REQUIRED');
  });

  it('approves a warning when acknowledged', async () => {
    mockRunVerification.mockResolvedValue(
      summary('warning', [
        { key: 'invoice_no', label: '发票号码', ok: false, severity: 'warning' },
      ])
    );

    const response = await approve({ acknowledgeVerification: true });
    expect(response.status).toBe(200);
  });

  it('approves unverified invoices without acknowledgement (ack narrowing)', async () => {
    mockRunVerification.mockResolvedValue(summary('unverified'));

    const response = await approve({});
    expect(response.status).toBe(200);
  });
});
