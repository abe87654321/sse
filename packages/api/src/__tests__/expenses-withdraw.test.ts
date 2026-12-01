const mockQuery = jest.fn();
const mockFindById = jest.fn();

jest.mock('@sse/ai', () => ({ MINERU_PARSER_VERSION: 1 }));
jest.mock('../services/ai-engines', () => ({ createOCREngine: jest.fn() }));
jest.mock('../services/notifications', () => ({ sendNotificationSafe: jest.fn() }));
jest.mock('../services/audit', () => ({ auditFromRequest: jest.fn() }));
jest.mock('../services/payment-receipt-verifier', () => ({
  queuePaymentReceiptVerification: jest.fn(),
  runPaymentReceiptVerification: jest.fn(),
}));
jest.mock('../middleware/upload', () => ({
  uploadInvoice: { single: () => (_req: any, _res: any, next: any) => next() },
  uploadPaymentReceipt: { single: () => (_req: any, _res: any, next: any) => next() },
  validateUploadSignature: () => 'pdf',
}));
jest.mock('../storage/minio-storage', () => ({
  MinioStorage: jest.fn().mockImplementation(() => ({
    calculateChecksum: jest.fn(() => 'checksum'),
    upload: jest.fn(),
    getObject: jest.fn(),
  })),
}));

jest.mock('@sse/db', () => ({
  pool: {
    query: (...args: any[]) => mockQuery(...args),
    connect: jest.fn(async () => ({
      query: (...args: any[]) => mockQuery(...args),
      release: jest.fn(),
    })),
  },
  withTransaction: jest.fn(async (_pool: any, fn: any) =>
    fn({ query: (...args: any[]) => mockQuery(...args) })
  ),
  PgExpenseRepo: jest.fn().mockImplementation(() => ({ findById: mockFindById })),
  PgReportSnapshotRepo: jest.fn().mockImplementation(() => ({ capture: jest.fn() })),
  PgVerificationHistoryRepo: jest.fn().mockImplementation(() => ({ recordRun: jest.fn() })),
  PgInvoiceRepo: jest.fn().mockImplementation(() => ({})),
  PgApprovalRuleRepo: jest.fn().mockImplementation(() => ({ findActive: jest.fn(async () => []) })),
  PgApprovalRecordRepo: jest.fn().mockImplementation(() => ({ findByReportId: jest.fn(async () => []) })),
  PgUserRepo: jest.fn().mockImplementation(() => ({ findById: jest.fn() })),
  PgApproverAssignmentRepo: jest.fn().mockImplementation(() => ({
    findApproverIdForDepartmentName: jest.fn(async () => null),
    findFallbackAdminId: jest.fn(async () => null),
    findDepartmentsForUser: jest.fn(async () => []),
  })),
  PgPaymentReceiptRepo: jest.fn().mockImplementation(() => ({})),
  PgPaymentAuditRepo: jest.fn().mockImplementation(() => ({})),
  PgExpensePolicyRepo: jest.fn().mockImplementation(() => ({ listActive: jest.fn(async () => []) })),
}));

import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { signToken } from '@sse/auth';
import { expenseRoutes } from '../routes/expenses';
import { errorHandler } from '../middleware/error';
import { sendNotificationSafe } from '../services/notifications';
import { auditFromRequest } from '../services/audit';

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
  app.use('/expenses', expenseRoutes);
  app.use(errorHandler);
  ({ url, server } = await listen(app));
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  (console.error as jest.Mock).mockRestore();
});

let lockedStatus = 'pending';
let records: any[] = [];

beforeEach(() => {
  jest.clearAllMocks();
  lockedStatus = 'pending';
  records = [
    { id: 'a1', approver_id: 'ap1', result: 'pending' },
    { id: 'a2', approver_id: 'ap2', result: 'pending' },
  ];
  mockFindById.mockResolvedValue({
    id: 'r1', userId: 'owner-1', serialNo: 'RE-1', title: '差旅', status: 'pending',
  });
  mockQuery.mockReset();
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes('FROM expense_reports') && sql.includes('FOR UPDATE')) {
      return { rows: [{ status: lockedStatus }] };
    }
    if (sql.includes('FROM approval_records') && sql.includes('FOR UPDATE')) {
      return { rows: records };
    }
    return { rows: [] };
  });
});

async function withdraw(user = 'owner-1') {
  const token = signToken({ userId: user, role: 'employee', department: '技术部' });
  return fetch(`${url}/expenses/r1/withdraw`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
}

describe('POST /expenses/:id/withdraw', () => {
  it('returns a pending submission to draft and notifies approvers', async () => {
    const response = await withdraw();
    const body = (await response.json()) as any;

    expect(response.status).toBe(200);
    expect(body.status).toBe('draft');
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM approval_records'),
      ['r1']
    );
    expect(sendNotificationSafe).toHaveBeenCalledTimes(2);
    expect(auditFromRequest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      action: 'expense.withdraw',
      entityId: 'r1',
    }));
  });

  it('rejects withdraw after someone has approved', async () => {
    records = [
      { id: 'a1', approver_id: 'ap1', result: 'approved' },
      { id: 'a2', approver_id: 'ap2', result: 'pending' },
    ];
    const response = await withdraw();
    const body = (await response.json()) as any;

    expect(response.status).toBe(409);
    expect(body.error.code).toBe('WITHDRAW_NOT_ALLOWED');
    expect(sendNotificationSafe).not.toHaveBeenCalled();
  });

  it('rejects withdraw when the report is not pending', async () => {
    lockedStatus = 'approved';
    const response = await withdraw();
    const body = (await response.json()) as any;
    expect(response.status).toBe(409);
    expect(body.error.code).toBe('WITHDRAW_NOT_ALLOWED');
  });

  it('rejects withdraw by a non-owner', async () => {
    const response = await withdraw('other-1');
    const body = (await response.json()) as any;
    expect(response.status).toBe(403);
    expect(body.error.code).toBe('FORBIDDEN');
  });
});
