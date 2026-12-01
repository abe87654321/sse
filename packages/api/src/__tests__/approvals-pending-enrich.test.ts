const mockQuery = jest.fn();

jest.mock('@sse/db', () => ({
  pool: { query: (...args: any[]) => mockQuery(...args) },
  withTransaction: jest.fn(),
  PgApprovalRecordRepo: jest.fn().mockImplementation(() => ({})),
  PgExpenseRepo: jest.fn().mockImplementation(() => ({})),
  PgApprovalRuleRepo: jest.fn().mockImplementation(() => ({})),
  PgApproverAssignmentRepo: jest.fn().mockImplementation(() => ({
    findApproverIdForDepartmentName: jest.fn(async () => null),
    findFallbackAdminId: jest.fn(async () => null),
    findDepartmentsForUser: jest.fn(async () => []),
  })),
  PgUserRepo: jest.fn().mockImplementation(() => ({})),
  PgReportSnapshotRepo: jest.fn().mockImplementation(() => ({})),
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

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600 * 1000).toISOString();

function seedRows() {
  const pending = [
    {
      id: 'ar2', report_id: 'rep2', step: 1, approver_id: 'u-1',
      step_started_at: hoursAgo(1), result: 'pending',
      serial_no: 'RE-2', title: '新单', total_amount: '100',
      user_id: 'u2', applicant_name: '李四', department: '技术部',
    },
    {
      id: 'ar1', report_id: 'rep1', step: 1, approver_id: 'u-1',
      step_started_at: hoursAgo(60), result: 'pending',
      serial_no: 'RE-1', title: '旧单', total_amount: '600',
      user_id: 'u1', applicant_name: '张三', department: '技术部',
    },
  ];
  const invoices = [
    {
      report_id: 'rep1',
      verification_status: 'warning',
      verification_result: { checks: [{ key: 'item_amount', label: '金额', ok: false, severity: 'error' }] },
    },
    {
      report_id: 'rep2',
      verification_status: 'pass',
      verification_result: { checks: [] },
    },
  ];
  const counts = [
    { user_id: 'u1', submitted_count: '1' },
    { user_id: 'u2', submitted_count: '3' },
  ];

  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes('submitted_count')) return { rows: counts };
    if (sql.includes('FILTER (')) return { rows: [] };
    if (sql.includes('SELECT ei.report_id')) return { rows: invoices };
    if (sql.includes('ORDER BY ar.step_started_at')) return { rows: pending };
    return { rows: [] };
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

beforeEach(() => {
  mockQuery.mockReset();
  seedRows();
});

function token() {
  return signToken({ userId: 'u-1', role: 'dept_approver', department: '技术部' });
}

async function getPending(query = '') {
  const response = await fetch(`${url}/approvals/pending${query}`, {
    headers: { authorization: `Bearer ${token()}` },
  });
  return { response, body: (await response.json()) as any };
}

describe('GET /approvals/pending enrichment', () => {
  it('adds waiting time, risk and verification status', async () => {
    const { response, body } = await getPending();

    expect(response.status).toBe(200);
    expect(body).toHaveLength(2);

    const old = body.find((item: any) => item.reportId === 'rep1');
    expect(old).toMatchObject({ risk: 'red', verificationStatus: 'warning' });
    expect(old.waitingHours).toBeGreaterThan(48);

    const fresh = body.find((item: any) => item.reportId === 'rep2');
    expect(fresh).toMatchObject({ risk: 'green', verificationStatus: 'pass' });
  });

  it('filters by risk', async () => {
    const { body } = await getPending('?risk=red');
    expect(body).toHaveLength(1);
    expect(body[0].reportId).toBe('rep1');
  });

  it('sorts oldest first when requested', async () => {
    const { body } = await getPending('?sort=oldest');
    expect(body[0].reportId).toBe('rep1');
  });

  it('keeps the source order when no sort is requested', async () => {
    const { body } = await getPending();
    expect(body[0].reportId).toBe('rep2');
  });
});
