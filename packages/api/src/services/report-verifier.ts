import type {
  InvoiceVerificationSummary,
  VerificationHistoryCause,
} from '@sse/shared';
import type { VerificationRunActor, VerificationSourceInvoice } from '@sse/core';
import { shouldReOcr, verifyInvoices } from '@sse/core';
import { MINERU_PARSER_VERSION } from '@sse/ai';
import {
  PgExpenseRepo,
  PgInvoiceRepo,
  PgVerificationHistoryRepo,
  pool,
  withTransaction,
} from '@sse/db';
import { createOCREngine } from './ai-engines';
import { MinioStorage } from '../storage/minio-storage';

const expenseRepo = new PgExpenseRepo();
const invoiceRepo = new PgInvoiceRepo();
let historyRepo: PgVerificationHistoryRepo | undefined;
function getHistoryRepo(): PgVerificationHistoryRepo {
  if (!historyRepo) historyRepo = new PgVerificationHistoryRepo();
  return historyRepo;
}
const minio = new MinioStorage();

export type RunReportVerificationOptions = {
  force?: boolean;
  actor: VerificationRunActor;
  cause?: VerificationHistoryCause;
  canSeeDuplicateDetails?: boolean;
};

export async function runReportVerification(
  reportId: string,
  opts: RunReportVerificationOptions
): Promise<InvoiceVerificationSummary> {
  const force = opts.force === true;
  const report = await expenseRepo.findById(reportId);
  if (!report) throw new Error('报销单不存在');

  const { rows: invoiceRows } = await pool.query(
    `SELECT i.*
       FROM invoices i
       JOIN expense_items ei ON ei.id = i.item_id
      WHERE ei.report_id = $1`,
    [report.id]
  );

  const needsOcr = invoiceRows.some((row: any) =>
    shouldReOcr(row.ocr_result, force, MINERU_PARSER_VERSION)
  );
  const engine = needsOcr ? createOCREngine() : null;
  const ocrByInvoiceId = new Map<string, any>();
  const ocrErrorByInvoiceId = new Map<string, string>();

  for (const row of invoiceRows) {
    const invoice = mapInvoiceRow(row);
    if (!shouldReOcr(invoice.ocrResult, force, MINERU_PARSER_VERSION)) {
      if (invoice.ocrResult) ocrByInvoiceId.set(invoice.id, invoice.ocrResult);
      continue;
    }
    if (!engine) {
      ocrErrorByInvoiceId.set(invoice.id, '发票 OCR 引擎未启用');
      continue;
    }
    try {
      const buffer = await minio.getObject(invoice.storageKey, invoice.storageBucket);
      const ocr = await engine.parseInvoice(buffer, invoice.fileName);
      ocrByInvoiceId.set(invoice.id, ocr);
    } catch (error: any) {
      ocrErrorByInvoiceId.set(invoice.id, error?.message || '发票识别失败');
    }
  }

  const canSeeDuplicateDetails = opts.canSeeDuplicateDetails === true;

  return withTransaction(pool, async (client) => {
    const { rows: lockedReportRows } = await client.query(
      'SELECT total_amount FROM expense_reports WHERE id = $1 FOR UPDATE',
      [report.id]
    );
    const reportTotal = Number(lockedReportRows[0]?.total_amount ?? report.totalAmount);

    const { rows: itemRows } = await client.query(
      'SELECT * FROM expense_items WHERE report_id = $1 ORDER BY expense_date',
      [report.id]
    );
    const items = itemRows.map(mapItemRow);
    const itemIds = items.map((item: any) => item.id);

    const { rows: freshInvoiceRows } = itemIds.length > 0
      ? await client.query('SELECT * FROM invoices WHERE item_id = ANY($1)', [itemIds])
      : { rows: [] as any[] };

    const sources: VerificationSourceInvoice[] = [];
    for (const row of freshInvoiceRows) {
      const invoice = mapInvoiceRow(row);
      const reOcrNeeded = shouldReOcr(
        invoice.ocrResult,
        force,
        MINERU_PARSER_VERSION
      );
      const ocr = reOcrNeeded
        ? (ocrByInvoiceId.get(invoice.id) ?? null)
        : (invoice.ocrResult ?? null);
      if (ocr && (!invoice.ocrResult || (ocr.invoiceNo && !invoice.invoiceNo))) {
        await invoiceRepo.updateOcrResult(invoice.id, ocr, ocr.invoiceNo, client);
      }
      const duplicates = ocr?.invoiceNo
        ? (
            await invoiceRepo.findDuplicatesByInvoiceNo(
              ocr.invoiceNo,
              invoice.id,
              client
            )
          ).map((duplicate) =>
            canSeeDuplicateDetails
              ? duplicate
              : { invoiceId: duplicate.invoiceId, restricted: true }
          )
        : [];
      sources.push({
        id: invoice.id,
        itemId: invoice.itemId,
        fileName: invoice.fileName,
        ocrResult: ocr,
        ocrError: reOcrNeeded ? ocrErrorByInvoiceId.get(invoice.id) : undefined,
        duplicates,
      });
    }

    const freshSummary = verifyInvoices({
      reportTotal,
      items: items.map((item: any) => ({
        id: item.id,
        amount: item.amount,
        expenseDate: item.expenseDate,
      })),
      invoices: sources,
    });

    const sourcesById = new Map(sources.map((source) => [source.id, source]));
    const historyStatus =
      freshSummary.status === 'pending' ? 'unverified' : freshSummary.status;
    const historyItems: any[] = [];
    for (const view of freshSummary.invoices) {
      const source = sourcesById.get(view.invoiceId);
      const itemStatus = view.status === 'pending' ? 'unverified' : view.status;
      const result = {
        status: itemStatus,
        checks: view.checks,
        summary: view.message || '',
        checkedAt: freshSummary.checkedAt,
        ocr: source?.ocrResult ?? undefined,
        duplicates: view.duplicates,
      };
      await invoiceRepo.updateVerification(view.invoiceId, view.status, result, client);
      historyItems.push({
        subjectId: view.invoiceId,
        itemId: view.itemId,
        fileName: view.fileName,
        status: itemStatus,
        result,
      });
    }

    await getHistoryRepo().recordRun(
      {
        reportId: report.id,
        kind: 'invoice',
        eventType: 'verify',
        cause: opts.cause ?? (force ? 'force_ocr' : 'manual'),
        actor: opts.actor,
        status: historyStatus,
        summary: {
          status: historyStatus,
          checkedAt: freshSummary.checkedAt,
          summary: freshSummary.summary,
          counts: freshSummary.counts,
          checks: freshSummary.checks,
        },
        checkedAt: freshSummary.checkedAt,
        items: historyItems,
      },
      client
    );

    return freshSummary;
  });
}

function mapItemRow(row: any) {
  const expenseDate = row.expense_date instanceof Date
    ? row.expense_date.toISOString().slice(0, 10)
    : row.expense_date;
  return {
    id: row.id,
    reportId: row.report_id,
    categoryId: row.category_id,
    amount: Number(row.amount),
    expenseDate,
    description: row.description,
  };
}

function mapInvoiceRow(row: any) {
  return {
    id: row.id,
    itemId: row.item_id,
    fileName: row.file_name,
    fileFormat: row.file_format,
    fileSize: row.file_size,
    storageKey: row.storage_key,
    storageBucket: row.storage_bucket,
    checksum: row.checksum,
    invoiceNo: row.invoice_no ?? undefined,
    ocrResult: row.ocr_result ?? undefined,
    verificationStatus: row.verification_status ?? 'pending',
    verificationResult: row.verification_result ?? undefined,
    verifiedAt: row.verified_at ?? undefined,
    uploadedAt: row.uploaded_at,
  };
}
