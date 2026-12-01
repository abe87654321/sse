import { Router, Request, Response, NextFunction } from 'express';
import { PgApprovalRecordRepo, PgExpenseRepo, PgApprovalRuleRepo, PgApproverAssignmentRepo, PgUserRepo, PgReportSnapshotRepo, pool, withTransaction } from '@sse/db';
import { ApprovalEngine, deriveApprovalRisk, NoApproverError } from '@sse/core';
import { ApprovalResult, ReportStatus, UserRole } from '@sse/shared';
import type { InvoiceVerificationSummary } from '@sse/shared';
import { expenseApprovedMessage, expenseRejectedMessage } from '@sse/notifications';
import { authMiddleware } from '@sse/auth';
import { requireRole, requireWritable } from '../middleware/rbac';
import { AppError } from '../middleware/error';
import { sendNotificationSafe } from '../services/notifications';
import { runReportVerification } from '../services/report-verifier';
import {
  computeReportListRisk,
  enrichPendingApprovals,
  filterAndSortPending,
} from '../services/approval-inbox';
import type { PendingFilters } from '../services/approval-inbox';

const router = Router();
const recordRepo = new PgApprovalRecordRepo();
const ruleRepo = new PgApprovalRuleRepo();
const expenseRepo = new PgExpenseRepo();
const approverRepo = new PgApproverAssignmentRepo();
const engine = new ApprovalEngine(ruleRepo, recordRepo, approverRepo);
const snapshotRepo = new PgReportSnapshotRepo();

function notifyApproved(report: { id: string; userId: string; serialNo: string; title: string }) {
  void sendNotificationSafe(
    report.userId,
    expenseApprovedMessage({ id: report.id, serialNo: report.serialNo, title: report.title }),
  );
}

function asyncWrap(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function toNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parsePendingFilters(query: Request['query']): PendingFilters {
  const risk =
    query.risk === 'red' || query.risk === 'yellow' || query.risk === 'green'
      ? query.risk
      : undefined;
  const sort =
    query.sort === 'oldest' || query.sort === 'amount' || query.sort === 'risk'
      ? query.sort
      : undefined;
  return {
    department:
      typeof query.department === 'string' && query.department.length > 0
        ? query.department
        : undefined,
    risk,
    amountMin: toNumber(query.amountMin),
    amountMax: toNumber(query.amountMax),
    waitingMoreThan: toNumber(query.waitingMoreThan),
    sort,
  };
}

router.use(authMiddleware);
router.use(requireWritable());

router.get(
  '/pending',
  asyncWrap(async (req, res) => {
    const { role, userId } = req.user!;

    if (role !== UserRole.DEPT_APPROVER && role !== UserRole.FINANCE && role !== UserRole.ADMIN) {
      throw new AppError(403, 'UNAUTHORIZED', '无权查看审批列表');
    }

    let query: string;
    let values: any[];

    if (role === UserRole.ADMIN) {
      query = `
        SELECT ar.*, er.serial_no, er.title, er.total_amount, er.user_id, u.name as applicant_name, d.name AS department
        FROM approval_records ar
        JOIN expense_reports er ON er.id = ar.report_id
        JOIN users u ON u.id = er.user_id
        JOIN departments d ON d.id = u.department_id
        WHERE ar.result = $1
        ORDER BY ar.step_started_at DESC
      `;
      values = [ApprovalResult.PENDING];
    } else if (role === UserRole.FINANCE) {
      query = `
        SELECT ar.*, er.serial_no, er.title, er.total_amount, er.user_id, u.name as applicant_name, d.name AS department
        FROM approval_records ar
        JOIN expense_reports er ON er.id = ar.report_id
        JOIN users u ON u.id = er.user_id
        JOIN departments d ON d.id = u.department_id
        WHERE ar.result = $1
          AND (ar.approver_id::text = $2 OR ar.approver_id::text = $3)
        ORDER BY ar.step_started_at DESC
      `;
      values = [ApprovalResult.PENDING, userId, role];
    } else {
      // Records are assigned to a concrete user id; a multi-department approver
      // simply receives pending records for every department they approve.
      query = `
        SELECT ar.*, er.serial_no, er.title, er.total_amount, er.user_id, u.name as applicant_name, d.name AS department
        FROM approval_records ar
        JOIN expense_reports er ON er.id = ar.report_id
        JOIN users u ON u.id = er.user_id
        JOIN departments d ON d.id = u.department_id
        WHERE ar.result = $1
          AND (ar.approver_id::text = $2 OR ar.approver_id::text = $3)
        ORDER BY ar.step_started_at DESC
      `;
      values = [ApprovalResult.PENDING, userId, role];
    }

    const { rows } = await pool.query(query, values);
    const enriched = await enrichPendingApprovals(rows);
    res.json(filterAndSortPending(enriched, parsePendingFilters(req.query)));
  })
);

router.post(
  '/:reportId/approve',
  asyncWrap(async (req, res) => {
    res.json(await approveReport(req.params.reportId, req.user!, req.body));
  })
);

async function approveReport(
  reportId: string,
  actor: { role: string; userId: string },
  body: { comment?: string; acknowledgeVerification?: boolean },
): Promise<{ message: string; result: string; nextStep?: number | null }> {
    const { comment, acknowledgeVerification } = body;
    const { role, userId } = actor;

    const report = await expenseRepo.findById(reportId);
    if (!report) {
      throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    }

    const records = await recordRepo.findByReportId(reportId);
    const pendingRecord = records.find(
      (r) => r.result === ApprovalResult.PENDING &&
        (role === UserRole.ADMIN || r.approverId === userId)
    );

    if (!pendingRecord) {
      throw new AppError(400, 'INVALID_PARAMS', `没有需要你审批的步骤 ${role}`);
    }

    const invoiceCount = (
      await pool.query(
        `SELECT 1
           FROM invoices i
           JOIN expense_items ei ON ei.id = i.item_id
          WHERE ei.report_id = $1
          LIMIT 1`,
        [reportId]
      )
    ).rows.length;

    if (invoiceCount > 0) {
      const summary = await runReportVerification(reportId, {
        force: false,
        actor: { type: 'user', id: userId, role },
        cause: 'system',
        canSeeDuplicateDetails: true,
      });
      const { risk, reasons } = deriveApprovalRisk(summary);
      if (risk === 'blocked') {
        throw new AppError(
          409,
          'VERIFICATION_BLOCKED',
          '存在阻断性核对差异，需驳回或由管理员复核',
          {
            risk,
            reasons,
            checks: collectFailingChecks(summary),
            verificationSummary: summary,
          }
        );
      }
      if (risk === 'warning' && acknowledgeVerification !== true) {
        throw new AppError(
          409,
          'VERIFICATION_ACK_REQUIRED',
          '存在核对差异，请确认后再审批',
          {
            risk,
            reasons,
            checks: collectFailingChecks(summary),
            verificationSummary: summary,
          }
        );
      }
    }

    const { rows: items } = await pool.query(
      'SELECT category_id FROM expense_items WHERE report_id = $1',
      [reportId]
    );
    const categoryIds = items.map((r: any) => r.category_id);

    const matchedRule = await engine.matchRule(report.totalAmount, categoryIds);
    const userRepo = new PgUserRepo();
    const reporter = await userRepo.findById(report.userId);
    const ownerDepartment = reporter?.department || '';

    let isLast = true;
    if (matchedRule) {
      if (matchedRule.approvalChain.length > 1) {
        const { effectiveChain, merged } = await engine.dedupeApprovalChain(
          matchedRule, userRepo, ownerDepartment
        );
        if (merged) {
          matchedRule.approvalChain = effectiveChain;
        }
      }

      isLast = engine.isLastStep(matchedRule, pendingRecord.step);
      if (!isLast) {
        try {
          await engine.resolveNextAssignee(
            matchedRule,
            pendingRecord.step,
            userRepo,
            ownerDepartment
          );
        } catch (error) {
          if (error instanceof NoApproverError) {
            throw new AppError(400, 'NO_APPROVER', '未找到下一审批步骤的审批人，请检查部门与角色配置');
          }
          throw error;
        }
      }
    }

    const action = {
      recordId: pendingRecord.id,
      step: pendingRecord.step,
      result: ApprovalResult.APPROVED,
      comment,
    };

    let nextStep: number | null = null;
    await withTransaction(pool, async (client) => {
      if (acknowledgeVerification === true) {
        await client.query(
          'UPDATE approval_records SET verification_acknowledged = true WHERE id = $1',
          [pendingRecord.id]
        );
      }

      await engine.approveStep(
        reportId,
        pendingRecord.step,
        ApprovalResult.APPROVED,
        comment,
        client
      );

      if (!matchedRule || isLast) {
        await expenseRepo.updateStatus(reportId, ReportStatus.APPROVED, undefined, client);
      } else {
        let nextRecord;
        try {
          nextRecord = await engine.createNextStep(
            reportId,
            matchedRule,
            pendingRecord.step,
            userRepo,
            ownerDepartment,
            client
          );
        } catch (error) {
          if (error instanceof NoApproverError) {
            throw new AppError(400, 'NO_APPROVER', '未找到下一审批步骤的审批人，请检查部门与角色配置');
          }
          throw error;
        }
        if (!nextRecord) {
          throw new AppError(400, 'NO_APPROVER', '未找到下一审批步骤的审批人，请检查部门与角色配置');
        }
        nextStep = nextRecord.step;
        await expenseRepo.updateStatus(reportId, ReportStatus.PENDING, nextRecord.step, client);
      }

      await snapshotRepo.capture(
        {
          reportId,
          snapshotType: 'approve',
          actor: { type: 'user', id: userId, role },
          rule: matchedRule,
          action,
        },
        client
      );
    });

    if (!matchedRule) {
      notifyApproved(report);
      return { message: '审批成功（无匹配规则，直接通过）', result: ApprovalResult.APPROVED };
    }

    if (isLast) {
      notifyApproved(report);
      return { message: '审批成功，流程结束', result: ApprovalResult.APPROVED };
    }

    return { message: '审批成功，已推进至下一审批步骤', result: ApprovalResult.APPROVED, nextStep };
}

router.post(
  '/:reportId/reject',
  asyncWrap(async (req, res) => {
    res.json(await rejectReport(req.params.reportId, req.user!, req.body));
  })
);

async function rejectReport(
  reportId: string,
  actor: { role: string; userId: string },
  body: { comment?: string },
): Promise<{ message: string; result: string }> {
    const { comment } = body;
    const { role, userId } = actor;

    if (typeof comment !== 'string' || !comment.trim()) {
      throw new AppError(400, 'INVALID_PARAMS', '驳回时必须填写意见');
    }

    const report = await expenseRepo.findById(reportId);
    if (!report) {
      throw new AppError(404, 'NOT_FOUND', '报销单不存在');
    }

    const records = await recordRepo.findByReportId(reportId);
    const pendingRecord = records.find(
      (r) => r.result === ApprovalResult.PENDING &&
        (role === UserRole.ADMIN || r.approverId === userId)
    );

    if (!pendingRecord) {
      throw new AppError(400, 'INVALID_PARAMS', '没有需要你审批的步骤');
    }

    await withTransaction(pool, async (client) => {
      await engine.approveStep(
        reportId,
        pendingRecord.step,
        ApprovalResult.REJECTED,
        comment,
        client
      );
      await expenseRepo.updateStatus(reportId, ReportStatus.REJECTED, undefined, client);
      await snapshotRepo.capture(
        {
          reportId,
          snapshotType: 'reject',
          actor: { type: 'user', id: userId, role },
          rule: null,
          action: {
            recordId: pendingRecord.id,
            step: pendingRecord.step,
            result: ApprovalResult.REJECTED,
            comment,
          },
        },
        client
      );
    });

    void sendNotificationSafe(
      report.userId,
      expenseRejectedMessage({ id: report.id, serialNo: report.serialNo, title: report.title }, comment),
    );

    return { message: '已驳回', result: ApprovalResult.REJECTED };
}

router.post(
  '/batch',
  asyncWrap(async (req, res) => {
    if (process.env.APPROVAL_BATCH !== 'true') {
      throw new AppError(503, 'APPROVAL_BATCH_DISABLED', '批量审批未启用');
    }

    const { action, ids, comment, acknowledgeVerification } = req.body ?? {};
    if (action !== 'approve' && action !== 'reject') {
      throw new AppError(400, 'INVALID_PARAMS', 'action 必须为 approve 或 reject');
    }
    if (!Array.isArray(ids)) {
      throw new AppError(400, 'INVALID_PARAMS', '请选择要处理的单据');
    }
    const uniqueIds = [
      ...new Set(ids.filter((id: any) => typeof id === 'string' && id.length > 0)),
    ] as string[];
    if (uniqueIds.length === 0) {
      throw new AppError(400, 'INVALID_PARAMS', '请选择要处理的单据');
    }
    if (uniqueIds.length > 50) {
      throw new AppError(400, 'INVALID_PARAMS', '单次最多处理 50 条');
    }
    if (action === 'reject' && (typeof comment !== 'string' || !comment.trim())) {
      throw new AppError(400, 'INVALID_PARAMS', '批量驳回必须填写原因');
    }

    const results: Array<{ id: string; ok: boolean; code?: string; message?: string }> = [];
    for (const id of uniqueIds) {
      try {
        if (action === 'reject') {
          await rejectReport(id, req.user!, { comment });
          results.push({ id, ok: true });
        } else {
          const risk = await computeReportListRisk(id);
          if (risk === 'red') {
            results.push({ id, ok: false, code: 'RISK_RED_SKIPPED', message: '红色风险项已跳过' });
            continue;
          }
          await approveReport(id, req.user!, { comment, acknowledgeVerification });
          results.push({ id, ok: true });
        }
      } catch (error) {
        if (error instanceof AppError) {
          results.push({ id, ok: false, code: error.code, message: error.message });
        } else {
          results.push({ id, ok: false, code: 'INTERNAL_ERROR', message: '处理失败' });
        }
      }
    }

    res.json({ results });
  })
);

function collectFailingChecks(summary: InvoiceVerificationSummary) {
  const all = [...summary.checks];
  for (const invoice of summary.invoices) {
    all.push(...invoice.checks);
  }
  return all.filter((check) => !check.ok && check.severity !== 'info');
}

export { router as approvalRoutes };
