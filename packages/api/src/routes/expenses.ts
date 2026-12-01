import { Router, Request, Response, NextFunction } from 'express';
import {
  PgExpenseRepo,
  PgInvoiceRepo,
  PgApprovalRuleRepo,
  PgApprovalRecordRepo,
  PgApproverAssignmentRepo,
  PgUserRepo,
  PgPaymentReceiptRepo,
  PgPaymentAuditRepo,
  PgReportSnapshotRepo,
  PgVerificationHistoryRepo,
  pool,
  withTransaction,
} from '@sse/db';
import { ReportService, aggregateVerificationStatus, planItemSync, deriveApprovalRisk, evaluateReportDeletion, NoApproverError, ApprovalEngine, redactVerificationHistory } from '@sse/core';
import { ReportStatus, InvoiceFormat, UserRole, ApprovalResult } from '@sse/shared';
import { expenseWithdrawnMessage, paymentPaidMessage } from '@sse/notifications';
import { sendNotificationSafe } from '../services/notifications';
import type { ExpenseQuery } from '@sse/core';
import type { PaymentReceipt, InvoiceVerificationSummary, ApprovalRiskLevel, ApprovalRiskReason } from '@sse/shared';
import { runReportVerification } from '../services/report-verifier';
import { runPolicyCheck } from '../services/policy-check';
import { authMiddleware, canViewReport, canWriteReport } from '@sse/auth';
import { uploadInvoice, uploadPaymentReceipt, validateUploadSignature } from '../middleware/upload';
import { requireWritable } from '../middleware/rbac';
import { AppError } from '../middleware/error';
import { MinioStorage } from '../storage/minio-storage';
import { sendAttachment } from '../services/attachment';
import { auditFromRequest } from '../services/audit';
import {
  queuePaymentReceiptVerification,
  runPaymentReceiptVerification,
} from '../services/payment-receipt-verifier';

const router = Router();
const expenseRepo = new PgExpenseRepo();
const ruleRepo = new PgApprovalRuleRepo();
const recordRepo = new PgApprovalRecordRepo();
const invoiceRepo = new PgInvoiceRepo();
const paymentReceiptRepo = new PgPaymentReceiptRepo();
const paymentAuditRepo = new PgPaymentAuditRepo();
const snapshotRepo = new PgReportSnapshotRepo();
let historyRepo: PgVerificationHistoryRepo | undefined;
function getHistoryRepo(): PgVerificationHistoryRepo {
  if (!historyRepo) historyRepo = new PgVerificationHistoryRepo();
  return historyRepo;
}
const approverRepo = new PgApproverAssignmentRepo();
const approvalEngine = new ApprovalEngine(ruleRepo, recordRepo, approverRepo);
const reportService = new ReportService(expenseRepo, ruleRepo, recordRepo);
const minio = new MinioStorage();

function asyncWrap(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

async function assertReportWriteAccess(report: { userId: string }, user: { role: string; userId: string }) {
  if (!canWriteReport(user.role as UserRole, user.userId, report.userId)) {
    throw new AppError(403, 'UNAUTHORIZED', '无权修改此报销单');
  }
}

async function assertReportAccess(
  report: any,
  user: { role: string; department?: string; userId: string; approverDepartments?: string[] }
) {
  const { rows: ownerRows } = await pool.query(
    'SELECT d.name AS department FROM users u JOIN departments d ON d.id = u.department_id WHERE u.id = $1',
    [report.userId]
  );
  const ownerDept = ownerRows.length > 0 ? ownerRows[0].department : '';

  const allowed = canViewReport(
    user.role as UserRole,
    user.department || '',
    ownerDept,
    report.userId,
    user.userId,
    user.approverDepartments
  );
  if (!allowed) {
    throw new AppError(403, 'UNAUTHORIZED', '无权查看此报销单');
  }
}

router.use(authMiddleware);
router.use(requireWritable());

router.post(
  '/',
  asyncWrap(async (req, res) => {
    const dto = req.body;
    if (!dto.title || !dto.items || !Array.isArray(dto.items) || dto.items.length === 0) {
      throw new AppError(400, 'INVALID_PARAMS', '标题和费用明细不能为空');
    }

    const report = await reportService.submitReport(dto, req.user!.userId);
    const { rows: createdItems } = await pool.query(
      'SELECT * FROM expense_items WHERE report_id = $1 ORDER BY expense_date',
      [report.id]
    );
    res.status(201).json({ ...report, items: createdItems.map(mapItemRow) });
  })
);

router.get(
  '/',
  asyncWrap(async (req, res) => {
    const query: ExpenseQuery = {
      dateFrom: req.query.dateFrom as string | undefined,
      dateTo: req.query.dateTo as string | undefined,
      applicantId: req.query.applicantId as string | undefined,
      status: req.query.status as string | undefined,
      categoryId: req.query.categoryId as string | undefined,
      amountMin: req.query.amountMin ? Number(req.query.amountMin) : undefined,
      amountMax: req.query.amountMax ? Number(req.query.amountMax) : undefined,
      keyword: req.query.keyword as string | undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : 20,
      sortBy: req.query.sortBy === 'amount' ? 'amount' : req.query.sortBy === 'createdAt' ? 'createdAt' : undefined,
      sortOrder: req.query.sortOrder === 'asc' ? 'asc' : req.query.sortOrder === 'desc' ? 'desc' : undefined,
    };

    // applicantName → applicantId (search by applicant name)
    const applicantName = req.query.applicantName as string | undefined;
    if (applicantName && !query.applicantId) {
      const { rows: nameUsers } = await pool.query(
        'SELECT id FROM users WHERE name ILIKE $1 OR phone = $1 LIMIT 1',
        [`%${applicantName}%`]
      );
      if (nameUsers.length > 0) query.applicantId = nameUsers[0].id;
    }

    const { role, department, userId } = req.user!;

    let result: { results: any[]; total: number };

    if (
      role === UserRole.ADMIN ||
      role === UserRole.FINANCE ||
      role === UserRole.AUDITOR
    ) {
      result = await expenseRepo.findMany(query);
    } else if (role === UserRole.DEPT_APPROVER) {
      const scopeDepartments =
        req.user!.approverDepartments ?? (department ? [department] : []);
      const deptUsersResult =
        scopeDepartments.length > 0
          ? await pool.query(
              'SELECT u.id FROM users u JOIN departments d ON d.id = u.department_id WHERE d.name = ANY($1)',
              [scopeDepartments]
            )
          : { rows: [] as any[] };
      const deptUserIds = deptUsersResult.rows.map((r: any) => r.id);

      const conditions: string[] = [];
      const values: any[] = [];
      let idx = 1;

      conditions.push(`er.user_id = ANY($${idx++})`);
      values.push(deptUserIds);

      if (query.dateFrom) { conditions.push(`er.created_at >= $${idx++}`); values.push(query.dateFrom); }
      if (query.dateTo) { conditions.push(`er.created_at <= $${idx++}`); values.push(query.dateTo); }
      if (query.applicantId) { conditions.push(`er.user_id = $${idx++}`); values.push(query.applicantId); }
      if (query.status) { conditions.push(`er.status = $${idx++}`); values.push(query.status); }
      if (query.keyword) {
        conditions.push(`(er.serial_no ILIKE $${idx} OR er.title ILIKE $${idx})`);
        values.push(`%${query.keyword}%`);
        idx++;
      }

      const where = `WHERE ${conditions.join(' AND ')}`;
      const page = query.page || 1;
      const pageSize = query.pageSize || 20;
      const offset = (page - 1) * pageSize;

      const [dataRes, countRes] = await Promise.all([
        pool.query(
          `SELECT er.*, u.name AS applicant_name,
                  COALESCE(
                    (SELECT array_agg(DISTINCT ec.name ORDER BY ec.name)
                       FROM expense_items ei
                       JOIN expense_categories ec ON ec.id = ei.category_id
                      WHERE ei.report_id = er.id),
                    ARRAY[]::text[]
                  ) AS category_names
             FROM expense_reports er
             JOIN users u ON u.id = er.user_id
            ${where}
            ORDER BY er.created_at DESC LIMIT $${idx++} OFFSET $${idx++}`,
          [...values, pageSize, offset]
        ),
        pool.query(`SELECT COUNT(*) FROM expense_reports er ${where}`, values),
      ]);

      result = {
        results: dataRes.rows.map(mapReportRow),
        total: parseInt(countRes.rows[0].count, 10),
      };
    } else {
      result = await expenseRepo.findManyByUser(userId, query);
    }

    res.json({
      results: result.results,
      total: result.total,
      page: query.page || 1,
      pageSize: query.pageSize || 20,
    });
  })
);

router.get(
  '/:id',
  asyncWrap(async (req, res) => {
    const report = await expenseRepo.findById(req.params.id);
    if (!report) {
      throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    }

    const { role, userId } = req.user!;
    await assertReportAccess(report, req.user!);

    const [itemsRes, records] = await Promise.all([
      pool.query('SELECT * FROM expense_items WHERE report_id = $1 ORDER BY expense_date', [report.id]),
      recordRepo.findByReportId(report.id),
    ]);

    const items = itemsRes.rows.map(mapItemRow);

    // enrich approval records with approver names
    const enrichedRecords = await Promise.all(records.map(async (r) => {
      let approverName = r.approverId;
      const { rows: userRows } = await pool.query('SELECT name, role FROM users WHERE id = $1::uuid', [r.approverId]).catch(() => ({ rows: [] as any[] }));
      if (userRows.length > 0) {
        approverName = userRows[0].name;
      } else {
        const roleLabels: Record<string, string> = { dept_approver: '部门审批人', finance: '财务', admin: '管理员' };
        approverName = roleLabels[r.approverId] || r.approverId;
      }
      return { ...r, approverName, comment: r.comment || undefined };
    }));

    // match rule name
    const categoryRows = items.length > 0
      ? await pool.query('SELECT category_id FROM expense_items WHERE report_id = $1', [report.id])
      : { rows: [] as any[] };
    const categoryIds = categoryRows.rows.map((r: any) => r.category_id);
    let ruleName = '';
    try {
      const ApprovalEngine = (await import('@sse/core')).ApprovalEngine;
      const engine = new ApprovalEngine(ruleRepo, recordRepo, approverRepo);
      const matchedRule = await engine.matchRule(report.totalAmount, categoryIds);
      ruleName = matchedRule?.name || '';
    } catch { /* rule matching optional */ }

    const isOwner = report.userId === userId;
    const isAdmin = role === UserRole.ADMIN;
    const isFinance = role === UserRole.FINANCE;
    const isAuditor = role === UserRole.AUDITOR;
    const isDraftOrRejected = report.status === ReportStatus.DRAFT || report.status === ReportStatus.REJECTED;
    const isPending = report.status === ReportStatus.PENDING;
    const isPaid = report.status === ReportStatus.PAID;

    const isApprovedOrPaid = report.status === ReportStatus.APPROVED || isPaid;

    let canApprove = false;
    let canReject = false;
    if (isPending && !isOwner) {
      const pendingRecord = records.find((r: { result: string; approverId: string }) =>
        r.result === ApprovalResult.PENDING &&
        (r.approverId === userId || r.approverId === role)
      );
      if (pendingRecord) {
        canApprove = true;
        canReject = true;
      }
    }

    const viewerActions = {
      canEdit: !isAuditor && (!isApprovedOrPaid && (isAdmin || (isOwner && isDraftOrRejected))),
      canSubmit: !isAuditor && (!isApprovedOrPaid && (isAdmin || (isOwner && isDraftOrRejected))),
      canDelete: !isAuditor && report.status === ReportStatus.DRAFT && (isAdmin || isOwner),
      canApprove: !isAuditor && ((!isApprovedOrPaid && isAdmin) || canApprove),
      canReject: !isAuditor && ((!isApprovedOrPaid && isAdmin) || canReject),
      canPay: !isAuditor && (isAdmin || isFinance) && report.status === ReportStatus.APPROVED,
      canManagePayment: !isAuditor && (isAdmin || isFinance) && isPaid,
      canWithdraw:
        !isAuditor &&
        isOwner &&
        isPending &&
        records.length > 0 &&
        records.every((r: { result: string }) => r.result === ApprovalResult.PENDING),
      canCopy: !isAuditor && isOwner,
    };

    const itemIds = items.map((i: any) => i.id);
    let invoices: any[] = [];
    if (itemIds.length > 0) {
      const { rows: invRows } = await pool.query(
        'SELECT * FROM invoices WHERE item_id = ANY($1)',
        [itemIds]
      );
      invoices = invRows.map(mapInvoiceRow);
      const canSeeDuplicateDetails =
        role === UserRole.ADMIN ||
        role === UserRole.FINANCE ||
        role === UserRole.DEPT_APPROVER;
      if (!canSeeDuplicateDetails) {
        invoices = invoices.map(redactInvoiceDuplicateDetails);
      }
    }

    let paidByName: string | undefined;
    if (report.paidBy) {
      const { rows: payerRows } = await pool.query('SELECT name FROM users WHERE id = $1', [report.paidBy]);
      paidByName = payerRows[0]?.name;
    }

    const receipt = await paymentReceiptRepo.findByReportId(report.id);
    const canSeePaymentDetails = isAdmin || isFinance;
    const paymentReceipts = receipt
      ? [mapPaymentReceiptForResponse(receipt, canSeePaymentDetails)]
      : [];
    const paymentAuditLogs = canSeePaymentDetails
      ? await paymentAuditRepo.findByReportId(report.id)
      : [];

    res.json({
      report: { ...report, paidByName },
      items,
      invoices,
      verificationSummary: buildVerificationSummary(invoices),
      approvalRecords: enrichedRecords,
      ruleName,
      paymentReceipts,
      paymentAuditLogs,
      viewerActions,
    });
  })
);

router.get(
  '/:id/snapshots',
  asyncWrap(async (req, res) => {
    const report = await expenseRepo.findById(req.params.id);
    if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    await assertReportAccess(report, req.user!);
    const items = await snapshotRepo.findByReportId(report.id);
    res.json({ items });
  })
);

router.get(
  '/:id/snapshots/:snapshotId',
  asyncWrap(async (req, res) => {
    const report = await expenseRepo.findById(req.params.id);
    if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    await assertReportAccess(report, req.user!);
    const detail = await snapshotRepo.findDetailByReport(report.id, req.params.snapshotId);
    if (!detail) throw new AppError(404, 'NOT_FOUND', '快照不存在');
    const { role } = req.user!;
    if (role !== UserRole.FINANCE && role !== UserRole.ADMIN) {
      if (detail.payload.payment?.receipt) {
        detail.payload.payment.receipt.verificationResult = null;
      }
    }
    res.json(detail);
  })
);

router.get(
  '/:id/verification-history',
  asyncWrap(async (req, res) => {
    const report = await expenseRepo.findById(req.params.id);
    if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    await assertReportAccess(report, req.user!);

    const role = req.user!.role;
    const canSeeReceipts = role === UserRole.FINANCE || role === UserRole.ADMIN;
    const requestedKind = req.query.kind as string | undefined;

    let kind: 'invoice' | 'payment_receipt' | undefined;
    if (requestedKind === 'invoice') {
      kind = 'invoice';
    } else if (requestedKind === 'payment_receipt') {
      if (!canSeeReceipts) {
        throw new AppError(403, 'UNAUTHORIZED', '仅财务或管理员可查看回单核对历史');
      }
      kind = 'payment_receipt';
    } else {
      kind = canSeeReceipts ? undefined : 'invoice';
    }

    const result = await getHistoryRepo().findRunsByReport({
      reportId: report.id,
      kind,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      offset: req.query.offset ? Number(req.query.offset) : undefined,
    });

    const canSeeDuplicates = canSeeReceipts || role === UserRole.DEPT_APPROVER;
    const items = result.items
      .map((run) => redactVerificationHistory(run, { canSeeDuplicates, canSeeReceipts }))
      .filter((run): run is NonNullable<typeof run> => run !== null);

    res.json({ ...result, items });
  })
);

router.post(
  '/:id/verify',
  asyncWrap(async (req, res) => {
    const force = req.body?.force === true;
    const report = await expenseRepo.findById(req.params.id);
    if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');

    await assertReportAccess(report, req.user!);
    if (force && !canWriteReport(req.user!.role as UserRole, req.user!.userId, report.userId)) {
      throw new AppError(403, 'UNAUTHORIZED', '仅单据本人或财务/管理员可强制重新识别');
    }

    const requestedCause = req.body?.cause;
    const allowedCauses = ['manual', 'invoice_uploaded', 'items_updated'];
    const cause = allowedCauses.includes(requestedCause)
      ? requestedCause
      : (force ? 'force_ocr' : 'manual');
    const canSeeDuplicateDetails =
      req.user!.role === UserRole.ADMIN ||
      req.user!.role === UserRole.FINANCE ||
      req.user!.role === UserRole.DEPT_APPROVER;

    const summary = await runReportVerification(report.id, {
      force,
      actor: { type: 'user', id: req.user!.userId, role: req.user!.role },
      cause,
      canSeeDuplicateDetails,
    });

    const risk = deriveApprovalRisk(summary);
    res.json({ ...summary, risk: risk.risk, riskReasons: risk.reasons });
  })
);

router.post(
  '/:id/policy-check',
  asyncWrap(async (req, res) => {
    const report = await expenseRepo.findById(req.params.id);
    if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    await assertReportAccess(report, req.user!);
    res.json(await runPolicyCheck(report.id));
  })
);

router.post(
  '/:id/payment-receipts',
  uploadPaymentReceipt.single('file'),
  asyncWrap(async (req, res) => {
    const { id } = req.params;
    const { role, userId } = req.user!;
    assertPaymentManager(role);

    const report = await expenseRepo.findById(id);
    if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    if (report.status !== ReportStatus.APPROVED && report.status !== ReportStatus.PAID) {
      throw new AppError(400, 'INVALID_PARAMS', '仅已通过或已付款的报销单可上传打款回单');
    }
    if (!req.file) throw new AppError(400, 'INVALID_PARAMS', '请上传打款回单');

    const ext = validateUploadSignature(req.file, ['pdf', 'png', 'jpg', 'jpeg']);
    const contentType = ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : 'image/jpeg';
    const checksum = minio.calculateChecksum(req.file.buffer);
    const storageKey = `payment-receipts/${id}/${Date.now()}.${ext}`;

    await minio.upload(storageKey, 'payment-receipts', req.file.buffer, contentType);
    const receipt = await withTransaction(pool, async (client) => {
      await client.query(
        'SELECT id FROM payment_receipts WHERE report_id = $1 FOR UPDATE',
        [id]
      );

      const existing = await paymentReceiptRepo.findByReportId(id, client);
      if (existing) {
        await getHistoryRepo().invalidateReceipt(
          {
            reportId: id,
            receiptId: existing.id,
            cause: 'receipt_replaced',
            reason: '打款回单被替换，原核对结果失效',
            actor: { type: 'user', id: userId, role },
          },
          client
        );
      }

      return paymentReceiptRepo.upsert(
        {
          reportId: id,
          fileName: req.file!.originalname,
          fileFormat: ext,
          fileSize: req.file!.size,
          storageKey,
          storageBucket: 'payment-receipts',
          checksum,
          uploadedBy: userId,
        },
        client
      );
    });

    queuePaymentReceiptVerification(receipt.id);
    res.status(201).json(mapPaymentReceiptForResponse(receipt, true));
  })
);

router.get(
  '/:id/payment-receipts/:receiptId/download',
  asyncWrap(async (req, res) => {
    const report = await expenseRepo.findById(req.params.id);
    if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    await assertReportAccess(report, req.user!);

    const receipt = await paymentReceiptRepo.findById(req.params.receiptId);
    if (!receipt || receipt.reportId !== report.id) {
      throw new AppError(404, 'NOT_FOUND', '打款回单不存在');
    }

    const buffer = await minio.getObject(receipt.storageKey, receipt.storageBucket);
    await auditFromRequest(req, {
      source: 'api',
      action: 'payment_receipt.download',
      entityType: 'payment_receipt',
      entityId: receipt.id,
      outcome: 'success',
      details: { reportId: report.id },
    });
    sendAttachment(res, buffer, receipt.fileName);
  })
);

router.post(
  '/:id/payment-receipts/:receiptId/verify',
  asyncWrap(async (req, res) => {
    assertPaymentManager(req.user!.role);

    const report = await expenseRepo.findById(req.params.id);
    if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');

    const receipt = await paymentReceiptRepo.findById(req.params.receiptId);
    if (!receipt || receipt.reportId !== report.id) {
      throw new AppError(404, 'NOT_FOUND', '打款回单不存在');
    }

    const result = await runPaymentReceiptVerification(
      receipt.id,
      req.body?.force === true,
      {
        actor: {
          type: 'user',
          id: req.user!.userId,
          role: req.user!.role,
        },
        cause: req.body?.force === true ? 'force_ocr' : 'manual',
      }
    );
    res.json(result);
  })
);

router.post(
  '/:id/pay',
  asyncWrap(async (req, res) => {
    const { id } = req.params;
    const { role, userId } = req.user!;
    assertPaymentManager(role);

    const paymentRef = normalizePaymentRef(req.body?.paymentRef);
    const paymentComment = normalizePaymentComment(req.body?.paymentComment ?? req.body?.comment);

    const report = await expenseRepo.findById(id);
    if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    if (report.status !== ReportStatus.APPROVED) {
      throw new AppError(400, 'INVALID_PARAMS', '仅已通过的报销单可打款');
    }

    const existingReceipt = await paymentReceiptRepo.findByReportId(id);
    const requestedReceiptId = typeof req.body?.receiptId === 'string' ? req.body.receiptId : undefined;
    let receipt = existingReceipt;
    if (requestedReceiptId) {
      receipt = await paymentReceiptRepo.findById(requestedReceiptId);
      if (!receipt || receipt.reportId !== id) {
        throw new AppError(400, 'INVALID_PARAMS', '打款回单不属于该报销单');
      }
    }

    if (!paymentRef && !receipt) {
      throw new AppError(400, 'INVALID_PARAMS', '请填写打款凭证号或上传打款回单');
    }

    await withTransaction(pool, async client => {
      const ok = await expenseRepo.markPaid(
        id,
        userId,
        paymentRef,
        paymentComment ?? undefined,
        client
      );
      if (!ok) {
        throw new AppError(409, 'PAY_STATE_CONFLICT', '报销单状态已变化，请刷新后重试');
      }

      await paymentAuditRepo.create(
        {
          reportId: id,
          action: 'mark_paid',
          operatorId: userId,
          before: { status: report.status },
          after: {
            status: ReportStatus.PAID,
            paymentRef: paymentRef ?? null,
            paymentComment: paymentComment ?? null,
            receiptId: receipt?.id ?? null,
          },
        },
        client
      );

      await snapshotRepo.capture(
        {
          reportId: id,
          snapshotType: 'pay',
          actor: { type: 'user', id: userId, role },
          rule: null,
        },
        client
      );
    });

    const updated = await expenseRepo.findById(id);

    if (receipt) queuePaymentReceiptVerification(receipt.id);

    void sendNotificationSafe(
      report.userId,
      paymentPaidMessage({ id: report.id, serialNo: report.serialNo, title: report.title }),
    );

    res.json({
      message: '已标记打款',
      paidAt: updated?.paidAt,
      paymentRef: updated?.paymentRef ?? null,
      receiptId: receipt?.id ?? null,
    });
  })
);

router.put(
  '/:id/payment',
  asyncWrap(async (req, res) => {
    const { id } = req.params;
    const { role, userId } = req.user!;
    assertPaymentManager(role);

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason) throw new AppError(400, 'INVALID_PARAMS', '请填写修改原因');

    const report = await expenseRepo.findById(id);
    if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    if (report.status !== ReportStatus.PAID) {
      throw new AppError(400, 'INVALID_PARAMS', '仅已付款的报销单可修改打款信息');
    }

    const nextRef = req.body?.paymentRef !== undefined
      ? normalizePaymentRef(req.body.paymentRef)
      : report.paymentRef;
    const nextComment = req.body?.paymentComment !== undefined
      ? normalizePaymentComment(req.body.paymentComment)
      : report.paymentComment ?? null;
    const receipt = await paymentReceiptRepo.findByReportId(id);

    if (!nextRef && !receipt) {
      throw new AppError(400, 'INVALID_PARAMS', '请填写打款凭证号或上传打款回单');
    }

    const before = {
      paymentRef: report.paymentRef ?? null,
      paymentComment: report.paymentComment ?? null,
      receiptId: receipt?.id ?? null,
    };

    await withTransaction(pool, async client => {
      const ok = await expenseRepo.updatePayment(
        id,
        {
          paymentRef: nextRef ?? null,
          paymentComment: nextComment ?? null,
          updatedBy: userId,
        },
        client
      );
      if (!ok) {
        throw new AppError(409, 'PAY_STATE_CONFLICT', '报销单状态已变化，请刷新后重试');
      }

      await paymentAuditRepo.create(
        {
          reportId: id,
          action: 'update_payment',
          operatorId: userId,
          reason,
          before,
          after: {
            paymentRef: nextRef ?? null,
            paymentComment: nextComment ?? null,
            receiptId: receipt?.id ?? null,
          },
        },
        client
      );
    });

    const updated = await expenseRepo.findById(id);
    res.json({ message: '打款信息已更新', report: updated });
  })
);

router.post(
  '/:id/payment/revert',
  asyncWrap(async (req, res) => {
    const { id } = req.params;
    const { role, userId } = req.user!;
    assertPaymentManager(role);

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason) throw new AppError(400, 'INVALID_PARAMS', '请填写撤销原因');

    const report = await expenseRepo.findById(id);
    if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    if (report.status !== ReportStatus.PAID) {
      throw new AppError(400, 'INVALID_PARAMS', '仅已付款的报销单可撤销打款');
    }

    const receipt = await paymentReceiptRepo.findByReportId(id);
    const before = {
      status: report.status,
      paymentRef: report.paymentRef ?? null,
      paymentComment: report.paymentComment ?? null,
      receiptId: receipt?.id ?? null,
    };

    await withTransaction(pool, async client => {
      const ok = await expenseRepo.revertPayment(id, userId, client);
      if (!ok) {
        throw new AppError(409, 'PAY_STATE_CONFLICT', '报销单状态已变化，请刷新后重试');
      }

      await paymentAuditRepo.create(
        {
          reportId: id,
          action: 'revert_payment',
          operatorId: userId,
          reason,
          before,
          after: { status: ReportStatus.APPROVED },
        },
        client
      );
    });

    res.json({ message: '已撤销打款', status: ReportStatus.APPROVED });
  })
);

router.put(
  '/:id',
  asyncWrap(async (req, res) => {
    const { id } = req.params;
    const { title, description, items } = req.body;

    const report = await expenseRepo.findById(id);
    if (!report) {
      throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    }
    if (report.userId !== req.user!.userId) {
      throw new AppError(403, 'UNAUTHORIZED', '无权修改此报销单');
    }
    if (report.status !== ReportStatus.DRAFT && report.status !== ReportStatus.REJECTED) {
      throw new AppError(400, 'INVALID_PARAMS', '只能修改草稿或已驳回状态的报销单');
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM expense_reports WHERE id = $1 FOR UPDATE', [id]);

      const setClauses: string[] = [];
      const setValues: any[] = [];
      let paramIdx = 1;

      if (title !== undefined) {
        setClauses.push(`title = $${paramIdx++}`);
        setValues.push(title);
      }
      if (description !== undefined) {
        setClauses.push(`description = $${paramIdx++}`);
        setValues.push(description);
      }

      if (setClauses.length > 0) {
        setClauses.push('updated_at = NOW()');
        setValues.push(id);
        await client.query(
          `UPDATE expense_reports SET ${setClauses.join(', ')} WHERE id = $${paramIdx}`,
          setValues
        );
      }

      if (items !== undefined && Array.isArray(items)) {
        const { rows: existingRows } = await client.query(
          'SELECT id FROM expense_items WHERE report_id = $1',
          [id]
        );
        const plan = planItemSync(
          existingRows.map((row: { id: string }) => row.id),
          items
        );

        await getHistoryRepo().invalidateInvoiceReport(
          {
            reportId: id,
            cause: 'items_updated',
            reason: '费用明细修改，原核对结果失效',
            actor: { type: 'user', id: req.user!.userId, role: req.user!.role },
          },
          client
        );

        for (const item of plan.updates) {
          await client.query(
            `UPDATE expense_items
                SET category_id = $1, amount = $2, expense_date = $3, description = $4
              WHERE id = $5 AND report_id = $6`,
            [item.categoryId, item.amount, item.expenseDate, item.description || '', item.id, id]
          );
        }

        for (const item of plan.inserts) {
          await client.query(
            `INSERT INTO expense_items (report_id, category_id, amount, expense_date, description)
             VALUES ($1, $2, $3, $4, $5)`,
            [id, item.categoryId, item.amount, item.expenseDate, item.description || '']
          );
        }

        if (plan.deleteIds.length > 0) {
          await client.query(
            'DELETE FROM expense_items WHERE report_id = $1 AND id = ANY($2)',
            [id, plan.deleteIds]
          );
        }

        const totalAmount = items.reduce(
          (sum: number, item: { amount: number }) => sum + Number(item.amount),
          0
        );

        await client.query(
          'UPDATE expense_reports SET total_amount = $1, updated_at = NOW() WHERE id = $2',
          [totalAmount, id]
        );
      }

      await client.query('COMMIT');

      const updated = await expenseRepo.findById(id);
      res.json(updated);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/:id/submit',
  asyncWrap(async (req, res) => {
    const { id } = req.params;
    const { userId, role } = req.user!;

    const report = await expenseRepo.findById(id);
    if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    if (report.userId !== userId) throw new AppError(403, 'UNAUTHORIZED', '无权操作');
    if (report.status !== ReportStatus.DRAFT && report.status !== ReportStatus.REJECTED) {
      throw new AppError(400, 'INVALID_PARAMS', '只能提交草稿或已驳回状态的报销单');
    }

    const invoiceCount = (
      await pool.query(
        `SELECT 1
           FROM invoices i
           JOIN expense_items ei ON ei.id = i.item_id
          WHERE ei.report_id = $1
          LIMIT 1`,
        [id]
      )
    ).rows.length;

    let verificationSummary: InvoiceVerificationSummary | null = null;
    let verificationRisk: ApprovalRiskLevel | undefined;
    let riskReasons: ApprovalRiskReason[] = [];
    if (invoiceCount > 0) {
      verificationSummary = await runReportVerification(id, {
        force: false,
        actor: { type: 'user', id: userId, role },
        cause: 'manual',
        canSeeDuplicateDetails: false,
      });
      const risk = deriveApprovalRisk(verificationSummary);
      verificationRisk = risk.risk;
      riskReasons = risk.reasons;
      if (risk.risk === 'blocked') {
        throw new AppError(
          409,
          'VERIFICATION_BLOCKED',
          '发票与明细存在阻断性差异，请先处理',
          {
            risk: risk.risk,
            reasons: risk.reasons,
            checks: collectFailingChecks(verificationSummary),
            verificationSummary,
          }
        );
      }
    }

    const policy = await runPolicyCheck(id);
    if (policy.status === 'blocked') {
      throw new AppError(409, 'POLICY_BLOCKED', '存在政策阻断项，请先处理', {
        status: policy.status,
        checks: policy.checks,
        policyVersions: policy.policyVersions,
      });
    }

    const { rows: items } = await pool.query(
      'SELECT category_id FROM expense_items WHERE report_id = $1',
      [id]
    );
    const categoryIds = items.map((r: any) => r.category_id);

    const matchedRule = await approvalEngine.matchRule(report.totalAmount, categoryIds);
    const userRepo = new PgUserRepo();
    const reporter = await userRepo.findById(report.userId);
    const dept = reporter?.department || '';

    if (matchedRule && matchedRule.approvalChain.length > 1) {
      const { effectiveChain, merged } = await approvalEngine.dedupeApprovalChain(
        matchedRule,
        userRepo,
        dept
      );
      if (merged) {
        matchedRule.approvalChain = effectiveChain;
      }
    }

    await withTransaction(pool, async (client) => {
      let currentStep = 0;
      if (matchedRule && matchedRule.approvalChain.length > 0) {
        const firstStep = matchedRule.approvalChain[0];
        if (firstStep.role || firstStep.assigneeId) {
          try {
            const record = await approvalEngine.startApproval(
              id,
              matchedRule,
              userRepo,
              dept,
              client
            );
            currentStep = record.step;
          } catch (error) {
            if (error instanceof NoApproverError) {
              throw new AppError(
                400,
                'NO_APPROVER',
                '未找到该审批步骤的审批人，请检查部门与角色配置'
              );
            }
            throw error;
          }
        }
      }

      await client.query(
        'UPDATE expense_reports SET status = $1, current_step = $2, submitted_at = NOW(), updated_at = NOW() WHERE id = $3',
        [ReportStatus.PENDING, currentStep, id]
      );

      await snapshotRepo.capture(
        {
          reportId: id,
          snapshotType: 'submit',
          actor: { type: 'user', id: userId, role },
          rule: matchedRule,
        },
        client
      );
    });

    res.json({
      message: '提交成功',
      status: ReportStatus.PENDING,
      verificationSummary,
      verificationRisk,
      riskReasons,
      policyStatus: policy.status,
      policyChecks: policy.checks,
      policyVersions: policy.policyVersions,
    });
  })
);

router.post(
  '/:id/withdraw',
  asyncWrap(async (req, res) => {
    const report = await expenseRepo.findById(req.params.id);
    if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    if (report.userId !== req.user!.userId) {
      throw new AppError(403, 'FORBIDDEN', '只能撤回自己的报销单');
    }

    let approverIds: string[] = [];
    await withTransaction(pool, async (client) => {
      const { rows: locked } = await client.query(
        'SELECT status FROM expense_reports WHERE id = $1 FOR UPDATE',
        [report.id]
      );
      if (locked[0]?.status !== ReportStatus.PENDING) {
        throw new AppError(409, 'WITHDRAW_NOT_ALLOWED', '当前状态不能撤回');
      }

      const { rows: records } = await client.query(
        'SELECT id, approver_id, result FROM approval_records WHERE report_id = $1 FOR UPDATE',
        [report.id]
      );
      if (records.length === 0) {
        throw new AppError(409, 'WITHDRAW_NOT_ALLOWED', '没有可撤回的审批步骤');
      }
      if (records.some((record: any) => record.result !== ApprovalResult.PENDING)) {
        throw new AppError(409, 'WITHDRAW_NOT_ALLOWED', '已有人审批过，请联系审批人驳回');
      }

      approverIds = [...new Set(records.map((record: any) => record.approver_id).filter(Boolean))];
      await client.query('DELETE FROM approval_records WHERE report_id = $1', [report.id]);
      await client.query(
        "UPDATE expense_reports SET status = 'draft', current_step = 0, submitted_at = NULL, updated_at = NOW() WHERE id = $1",
        [report.id]
      );
    });

    await auditFromRequest(req, {
      source: 'api',
      action: 'expense.withdraw',
      entityType: 'expense_report',
      entityId: report.id,
      outcome: 'success',
      details: { serialNo: report.serialNo },
    });

    for (const approverId of approverIds) {
      void sendNotificationSafe(
        approverId,
        expenseWithdrawnMessage({
          id: report.id,
          serialNo: report.serialNo,
          title: report.title,
        })
      );
    }

    res.json({ status: ReportStatus.DRAFT });
  })
);

router.delete(
  '/:id',
  asyncWrap(async (req, res) => {
    const { id } = req.params;

    const report = await expenseRepo.findById(id);
    if (!report) {
      throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    }

    const { rows: auditRows } = await pool.query(
      `SELECT
         EXISTS (SELECT 1 FROM approval_records WHERE report_id = $1) AS has_approval,
         EXISTS (SELECT 1 FROM payment_audit_logs WHERE report_id = $1) AS has_payment_audit`,
      [id]
    );
    const decision = evaluateReportDeletion({
      status: report.status,
      actorRole: req.user!.role,
      actorId: req.user!.userId,
      ownerId: report.userId,
      hasAuditRecords: Boolean(auditRows[0]?.has_approval || auditRows[0]?.has_payment_audit),
    });
    if (!decision.allowed) {
      throw new AppError(
        decision.code === 'FORBIDDEN' ? 403 : 409,
        decision.code,
        decision.message
      );
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM invoices WHERE item_id IN (SELECT id FROM expense_items WHERE report_id = $1)', [id]);
      await client.query('DELETE FROM expense_items WHERE report_id = $1', [id]);
      await client.query('DELETE FROM approval_records WHERE report_id = $1', [id]);
      await client.query('DELETE FROM expense_reports WHERE id = $1', [id]);
      await client.query('COMMIT');
      res.json({ message: '删除成功' });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/:id/items/:itemId/invoice',
  uploadInvoice.single('file'),
  asyncWrap(async (req, res) => {
    const { itemId } = req.params;

    if (!req.file) {
      throw new AppError(400, 'INVALID_PARAMS', '请上传发票文件');
    }

    const report = await expenseRepo.findById(req.params.id);
    if (!report) {
      throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    }

    const { rows: itemRows } = await pool.query(
      'SELECT * FROM expense_items WHERE id = $1 AND report_id = $2',
      [itemId, req.params.id]
    );
    if (itemRows.length === 0) {
      throw new AppError(404, 'NOT_FOUND', '费用明细不存在');
    }

    // Attaching/replacing an invoice mutates the report; approvers are read-only.
    await assertReportWriteAccess(report, req.user!);

    const crypto = await import('crypto');
    const checksum = minio.calculateChecksum(req.file.buffer);
    const ext = validateUploadSignature(req.file, ['pdf', 'ofd']);
    const storageKey = `invoices/${req.params.id}/${itemId}_${Date.now()}.${ext}`;

    await minio.upload(storageKey, 'invoices', req.file.buffer, ext === 'pdf' ? 'application/pdf' : 'application/ofd');

    const invoice = await withTransaction(pool, async (client) => {
      await client.query('SELECT id FROM expense_reports WHERE id = $1 FOR UPDATE', [req.params.id]);

      const created = await invoiceRepo.create(
        {
          itemId,
          fileName: req.file!.originalname,
          fileFormat: ext,
          fileSize: req.file!.size,
          storageKey,
          storageBucket: 'invoices',
          checksum,
        },
        client
      );

      await getHistoryRepo().invalidateInvoiceReport(
        {
          reportId: req.params.id,
          cause: 'invoice_uploaded',
          reason: '发票上传/替换，原核对结果失效',
          actor: { type: 'user', id: req.user!.userId, role: req.user!.role },
        },
        client
      );

      return created;
    });

    res.status(201).json(invoice);
  })
);

router.get(
  '/:id/items/:itemId/invoice/:invoiceId/download',
  asyncWrap(async (req, res) => {
    const inv = await invoiceRepo.findById(req.params.invoiceId);
    if (!inv || inv.itemId !== req.params.itemId) {
      throw new AppError(404, 'NOT_FOUND', '发票不存在');
    }

    const { rows: itemRows } = await pool.query(
      'SELECT report_id FROM expense_items WHERE id = $1 AND report_id = $2',
      [req.params.itemId, req.params.id]
    );
    if (itemRows.length === 0) {
      throw new AppError(404, 'NOT_FOUND', '发票不存在');
    }

    const report = await expenseRepo.findById(req.params.id);
    if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    await assertReportAccess(report, req.user!);

    const buffer = await minio.getObject(inv.storageKey, inv.storageBucket);
    await auditFromRequest(req, {
      source: 'api',
      action: 'invoice.download',
      entityType: 'invoice',
      entityId: inv.id,
      outcome: 'success',
      details: { reportId: report.id, itemId: inv.itemId },
    });
    sendAttachment(res, buffer, inv.fileName);
  })
);

function assertPaymentManager(role: string) {
  if (role !== UserRole.FINANCE && role !== UserRole.ADMIN) {
    throw new AppError(403, 'UNAUTHORIZED', '仅财务或管理员可操作打款');
  }
}

function normalizePaymentRef(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 100) {
    throw new AppError(400, 'INVALID_PARAMS', '打款凭证号不能超过 100 个字符');
  }
  return trimmed;
}

function normalizePaymentComment(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || null;
}

function mapPaymentReceiptForResponse(receipt: PaymentReceipt, includeDetails: boolean) {
  return {
    id: receipt.id,
    reportId: receipt.reportId,
    fileName: receipt.fileName,
    fileFormat: receipt.fileFormat,
    fileSize: receipt.fileSize,
    checksum: receipt.checksum,
    uploadedBy: receipt.uploadedBy,
    uploadedAt: receipt.uploadedAt,
    verificationStatus: receipt.verificationStatus,
    verifiedAt: receipt.verifiedAt,
    ...(includeDetails
      ? { verificationResult: receipt.verificationResult, ocrResult: receipt.ocrResult }
      : {}),
  };
}

function mapReportRow(row: any) {
  return {
    id: row.id,
    serialNo: row.serial_no,
    userId: row.user_id,
    applicantName: row.applicant_name ?? undefined,
    title: row.title,
    totalAmount: Number(row.total_amount),
    categoryNames: row.category_names ?? [],
    status: row.status,
    currentStep: row.current_step,
    submittedAt: row.submitted_at ?? undefined,
    completedAt: row.completed_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    description: row.description ?? undefined,
  };
}

function mapItemRow(row: any) {
  let expenseDate = row.expense_date;
  if (expenseDate instanceof Date) {
    expenseDate = expenseDate.toISOString().slice(0, 10);
  } else if (typeof expenseDate === 'string') {
    expenseDate = expenseDate.slice(0, 10);
  }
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

function redactInvoiceDuplicateDetails(invoice: any) {
  const duplicates = invoice?.verificationResult?.duplicates;
  if (!Array.isArray(duplicates) || duplicates.length === 0) return invoice;
  return {
    ...invoice,
    verificationResult: {
      ...invoice.verificationResult,
      duplicates: [{ restricted: true }],
    },
  };
}

function collectFailingChecks(summary: InvoiceVerificationSummary) {
  const all = [...summary.checks];
  for (const invoice of summary.invoices) {
    all.push(...invoice.checks);
  }
  return all.filter((check) => !check.ok && check.severity !== 'info');
}

function buildVerificationSummary(invoices: any[]) {
  const statuses = invoices.map((invoice) => invoice.verificationStatus || 'pending');
  const status = aggregateVerificationStatus(statuses);
  const counts = {
    total: invoices.length,
    pass: statuses.filter((s) => s === 'pass').length,
    warning: statuses.filter((s) => s === 'warning').length,
    unverified: statuses.filter((s) => s === 'unverified' || s === 'pending').length,
    pending: statuses.filter((s) => s === 'pending').length,
  };
  const timestamps = invoices
    .map((invoice) => (invoice.verifiedAt ? new Date(invoice.verifiedAt).getTime() : 0))
    .filter((time) => time > 0);
  const checkedAt = timestamps.length > 0 ? new Date(Math.max(...timestamps)).toISOString() : null;

  let summary = '暂无发票附件';
  if (counts.total > 0) {
    if (status === 'pass') summary = '全部发票核对通过';
    else if (counts.warning > 0) summary = `${counts.warning} 张发票核对存在差异`;
    else if (counts.unverified > 0) summary = `${counts.unverified} 张发票未核对`;
    else summary = '核对未通过';
  }

  const risk = deriveApprovalRisk({
    status,
    invoices: invoices.map((invoice) => ({
      checks: invoice.verificationResult?.checks ?? [],
    })),
  });

  return { status, checkedAt, summary, counts, risk: risk.risk, riskReasons: risk.reasons };
}

router.post(
  '/validate',
  asyncWrap(async (req, res) => {
    const { amount, categoryId, categoryName } = req.body;

    if (!amount || amount <= 0) {
      throw new AppError(400, 'INVALID_PARAMS', '请提供有效的 amount');
    }

    let categoryMatch: any = null;
    if (categoryId) {
      const { rows } = await pool.query('SELECT id, name FROM expense_categories WHERE id = $1', [categoryId]);
      categoryMatch = rows[0] || null;
    } else if (categoryName) {
      const { rows } = await pool.query('SELECT id, name FROM expense_categories WHERE name ILIKE $1 LIMIT 1', [`%${categoryName}%`]);
      categoryMatch = rows[0] || null;
    }

    const { rows: rules } = await pool.query(
      'SELECT * FROM approval_rules WHERE is_active = true AND min_amount <= $1 AND max_amount > $1 ORDER BY priority ASC',
      [amount]
    );
    let matchedRule = rules.length > 0 ? rules[0] : null;
    if (matchedRule && categoryMatch && matchedRule.category_ids && matchedRule.category_ids.length > 0) {
      if (!matchedRule.category_ids.includes(categoryMatch.id)) {
        matchedRule = rules.find((r: any) => !r.category_ids || r.category_ids.length === 0 || r.category_ids.includes(categoryMatch.id)) || null;
      }
    }

    const issues: string[] = [];
    const suggestions: string[] = [];
    if (!matchedRule) {
      issues.push('未匹配到有效的审批规则');
      suggestions.push('请管理员检查审批规则配置');
    } else {
      for (const step of (matchedRule.approval_chain || [])) {
        if (step.role) {
          const { rows: approvers } = await pool.query(
            "SELECT COUNT(*) as cnt FROM users WHERE role = $1 AND status = 'active'",
            [step.role]
          );
          if (parseInt(approvers[0].cnt, 10) === 0) {
            issues.push(`审批步骤 ${step.step}（${step.label || step.role}）没有在职审批人`);
            suggestions.push(`请为角色"${step.role}"添加在职用户`);
          }
        }
      }
    }
    if (!categoryMatch && (categoryId || categoryName)) {
      issues.push('指定费用类别不存在');
      suggestions.push('请使用系统已知费用类别');
    }

    res.json({
      valid: issues.length === 0,
      amount,
      category: categoryMatch ? { id: categoryMatch.id, name: categoryMatch.name } : null,
      matched_rule: matchedRule
        ? { name: matchedRule.name, amount_range: `${matchedRule.min_amount} - ${matchedRule.max_amount}`, approval_steps: matchedRule.approval_chain?.length || 0 }
        : null,
      issues,
      suggestions,
    });
  })
);

router.post(
  '/from-invoice',
  asyncWrap(async (req, res) => {
    const { imageBase64, fileFormat } = req.body;
    if (!imageBase64) throw new AppError(400, 'INVALID_PARAMS', '请提供 imageBase64');

    const { parseOcr } = await import('@sse/ocr');
    const { getEngine } = await import('./ontology-helpers');

    const ocrText = await parseOcr(imageBase64, fileFormat || 'image');
    if (!ocrText) throw new AppError(422, 'OCR_FAILED', '发票OCR识别无返回结果');

    const engine = getEngine();
    const extraction = await engine.extractor.extractFromInvoice(ocrText);
    if (!extraction.amount) {
      throw new AppError(422, 'EXTRACTION_EMPTY', '未能从发票提取到金额');
    }

    if (extraction.category) {
      const { rows: categories } = await pool.query('SELECT id FROM expense_categories WHERE name ILIKE $1 LIMIT 1', [`%${extraction.category}%`]);
      if (categories.length > 0) extraction.categoryId = categories[0].id;
    }

    let resolvedUserId = req.user!.userId;
    if (extraction.person?.name) {
      const { rows: users } = await pool.query('SELECT id FROM users WHERE name = $1 OR phone = $1', [extraction.person.name]);
      if (users.length > 0) {
        resolvedUserId = users[0].id;
        extraction.person.matchedUserId = resolvedUserId;
      }
    }

    const { valid, error, dto } = await engine.reasoner.reason(extraction);
    if (!valid) {
      res.json({ success: false, error, notified: ['role:admin'] });
      return;
    }

    const apiBase = process.env.PUBLIC_API_BASE || `http://localhost:${process.env.PORT || 3000}`;
    const token = req.headers.authorization?.split(' ')[1] || '';
    const executor = engine.executor;
    const actionResult = await executor.execute(dto!, resolvedUserId, token);

    if (actionResult.success && actionResult.report_id) {
      try { await engine.mapper.syncReportToOntology(actionResult.report_id); } catch { /* best effort */ }
    }

    res.json(actionResult);
  })
);

export { router as expenseRoutes };
