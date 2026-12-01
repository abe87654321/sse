const mockQuery = jest.fn();
const mockFindById = jest.fn();
const mockRecordRun = jest.fn();
const mockSnapshotCapture = jest.fn();
const mockFindDuplicates = jest.fn();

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
  PgReportSnapshotRepo: jest.fn().mockImplementation(() => ({ capture: mockSnapshotCapture })),
  PgVerificationHistoryRepo: jest.fn().mockImplementation(() => ({ recordRun: mockRecordRun })),
  PgInvoiceRepo: jest.fn().mockImplementation(() => ({
    updateOcrResult: jest.fn(),
    updateVerification: jest.fn(),
    findDuplicatesByInvoiceNo: (...args: any[]) => mockFindDuplicates(...args),
    create: jest.fn(),
  })),
  PgApprovalRuleRepo: jest.fn().mockImplementation(() => ({ findActive: jest.fn(async () => []) })),
  PgApprovalRecordRepo: jest.fn().mockImplementation(() => ({ findByReportId: jest.fn(async () => []) })),
  PgUserRepo: jest.fn().mockImplementation(() => ({ findById: jest.fn(async () => ({ department: '技术部' })) })),
  PgApproverAssignmentRepo: jest.fn().mockImplementation(() => ({
    findApproverIdForDepartmentName: jest.fn(async () => null),
    findFallbackAdminId: jest.fn(async () => null),
    findDepartmentsForUser: jest.fn(async () => []),
  })),
  PgPaymentReceiptRepo: jest.fn().mockImplementation(() => ({})),
  PgPaymentAuditRepo: jest.fn().mockImplementation(() => ({})),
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

function report() {
  return {
    id: 'r1',
    serialNo: 'RE-1',
    userId: 'owner-1',
    title: '差旅',
    totalAmount: 600,
    status: 'draft',
    currentStep: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function invoiceRow(totalAmount: number) {
  return {
    id: 'inv-1',
    item_id: 'it-1',
    file_name: 'a.pdf',
    file_format: 'pdf',
    file_size: 1024,
    storage_key: 'invoices/a.pdf',
    storage_bucket: 'invoices',
    checksum: 'abc',
    invoice_no: 'NO-1',
    ocr_result: { parserVersion: 1, invoiceNo: 'NO-1', totalAmount, invoiceDate: '2026-11-21' },
    verification_status: 'pending',
    verification_result: null,
    verified_at: null,
    uploaded_at: new Date('2026-11-21T08:00:00Z'),
  };
}

function routeQueries(itemAmount: number, invoiceAmount: number) {
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes('SELECT 1 FROM invoices')) return { rows: [{ ok: 1 }] };
    if (sql.includes('FROM invoices i')) return { rows: [invoiceRow(invoiceAmount)] };
    if (sql.includes('SELECT total_amount FROM expense_reports')) return { rows: [{ total_amount: String(itemAmount) }] };
    if (sql.includes('SELECT * FROM expense_items WHERE report_id')) {
      return {
        rows: [
          { id: 'it-1', report_id: 'r1', category_id: 'c1', amount: String(itemAmount), expense_date: '2026-11-21', description: 'x' },
        ],
      };
    }
    if (sql.includes('SELECT * FROM invoices WHERE item_id = ANY')) return { rows: [invoiceRow(invoiceAmount)] };
    if (sql.includes('SELECT category_id FROM expense_items')) return { rows: [{ category_id: 'c1' }] };
    return { rows: [] };
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockReset();
  mockFindById.mockResolvedValue(report());
  mockRecordRun.mockResolvedValue({ id: 'run-1' });
  mockFindDuplicates.mockResolvedValue([]);
});

async function submit() {
  const token = signToken({ userId: 'owner-1', role: 'employee', department: '技术部' });
  return fetch(`${url}/expenses/r1/submit`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
}

describe('POST /expenses/:id/submit verification gate', () => {
  it('blocks submit with 409 when the invoice amount does not match the item', async () => {
    routeQueries(580, 600);

    const response = await submit();
    const body = (await response.json()) as any;

    expect(response.status).toBe(409);
    expect(body.error.code).toBe('VERIFICATION_BLOCKED');
    expect(body.error.details.risk).toBe('blocked');
    const itemCheck = body.error.details.checks.find((c: any) => c.key === 'item_amount');
    expect(itemCheck).toMatchObject({ expected: 580, actual: 600 });
  });

  it('submits with 200 and returns the verification summary when amounts match', async () => {
    routeQueries(600, 600);

    const response = await submit();
    const body = (await response.json()) as any;

    expect(response.status).toBe(200);
    expect(body.verificationSummary.status).toBe('pass');
    expect(body.verificationRisk).toBe('pass');
  });
});
