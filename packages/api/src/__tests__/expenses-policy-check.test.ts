const mockQuery = jest.fn();
const mockFindById = jest.fn();
const mockRunPolicyCheck = jest.fn();

jest.mock('@sse/ai', () => ({ MINERU_PARSER_VERSION: 1 }));
jest.mock('../services/ai-engines', () => ({ createOCREngine: jest.fn() }));
jest.mock('../services/notifications', () => ({ sendNotificationSafe: jest.fn() }));
jest.mock('../services/audit', () => ({ auditFromRequest: jest.fn() }));
jest.mock('../services/payment-receipt-verifier', () => ({
  queuePaymentReceiptVerification: jest.fn(),
  runPaymentReceiptVerification: jest.fn(),
}));
jest.mock('../services/policy-check', () => ({
  runPolicyCheck: (...args: any[]) => mockRunPolicyCheck(...args),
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
  PgReportSnapshotRepo: jest.fn().mockImplementation(() => ({})),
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

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [{ department: '技术部' }] });
  mockFindById.mockResolvedValue({ id: 'r1', userId: 'owner-1', totalAmount: 600, status: 'draft' });
});

async function check(reportId = 'r1', user = 'owner-1') {
  const token = signToken({ userId: user, role: 'employee', department: '技术部' });
  return fetch(`${url}/expenses/${reportId}/policy-check`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
}

describe('POST /expenses/:id/policy-check', () => {
  it('returns the policy result (200 even when blocked)', async () => {
    mockRunPolicyCheck.mockResolvedValue({
      status: 'blocked',
      checks: [{ code: 'single_limit', label: '单笔上限', severity: 'blocking', message: 'x', expected: 3000, actual: 5000 }],
      policyVersions: [{ policyId: 'p1', version: 2 }],
    });

    const response = await check();
    const body = (await response.json()) as any;

    expect(response.status).toBe(200);
    expect(body.status).toBe('blocked');
    expect(body.checks[0]).toMatchObject({ code: 'single_limit', severity: 'blocking' });
    expect(mockRunPolicyCheck).toHaveBeenCalledWith('r1');
  });

  it('returns 404 when the report does not exist', async () => {
    mockFindById.mockResolvedValue(null);
    const response = await check();
    expect(response.status).toBe(404);
    expect(mockRunPolicyCheck).not.toHaveBeenCalled();
  });

  it('forbids unrelated employees', async () => {
    const response = await check('r1', 'other-1');
    expect(response.status).toBe(403);
    expect(mockRunPolicyCheck).not.toHaveBeenCalled();
  });
});
