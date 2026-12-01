import type {
  ApprovalListRisk,
  PendingApproval,
  VerificationCheck,
} from '@sse/shared';
import { aggregateVerificationStatus, deriveApprovalListRisk } from '@sse/core';
import { pool } from '@sse/db';

const DEFAULT_RED_AMOUNT_THRESHOLD = 5000;

function redAmountThreshold(): number {
  const raw = Number(process.env.APPROVAL_RED_AMOUNT_THRESHOLD);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_RED_AMOUNT_THRESHOLD;
}

type ReportVerification = {
  statuses: string[];
  invoiceChecks: VerificationCheck[][];
};

function toVerification(entry?: ReportVerification) {
  const statuses = entry?.statuses ?? [];
  return {
    status: aggregateVerificationStatus(statuses),
    checks: [] as VerificationCheck[],
    invoices: (entry?.invoiceChecks ?? []).map((checks) => ({ checks })),
  };
}

export async function enrichPendingApprovals(rows: any[]): Promise<PendingApproval[]> {
  if (rows.length === 0) return [];

  const reportIds = [...new Set(rows.map((row) => row.report_id))];
  const userIds = [...new Set(rows.map((row) => row.user_id))];

  const { rows: invoiceRows } = await pool.query(
    `SELECT ei.report_id, i.verification_status, i.verification_result
       FROM invoices i
       JOIN expense_items ei ON ei.id = i.item_id
      WHERE ei.report_id = ANY($1)`,
    [reportIds]
  );
  const verifications = new Map<string, ReportVerification>();
  for (const row of invoiceRows) {
    const entry = verifications.get(row.report_id) ?? { statuses: [], invoiceChecks: [] };
    entry.statuses.push(row.verification_status || 'pending');
    entry.invoiceChecks.push(row.verification_result?.checks ?? []);
    verifications.set(row.report_id, entry);
  }

  const { rows: rejectionRows } = await pool.query(
    `SELECT er.user_id,
            count(*) FILTER (
              WHERE ar.result = 'rejected' AND ar.approved_at >= now() - interval '30 days'
            ) AS recent_rejections
       FROM approval_records ar
       JOIN expense_reports er ON er.id = ar.report_id
      WHERE er.user_id = ANY($1)
      GROUP BY er.user_id`,
    [userIds]
  );
  const rejections = new Map<string, number>(
    rejectionRows.map((row) => [row.user_id, Number(row.recent_rejections)])
  );

  const { rows: countRows } = await pool.query(
    `SELECT user_id, count(*) AS submitted_count
       FROM expense_reports
      WHERE user_id = ANY($1)
        AND status IN ('pending', 'approved', 'paid', 'rejected')
      GROUP BY user_id`,
    [userIds]
  );
  const submittedCounts = new Map<string, number>(
    countRows.map((row) => [row.user_id, Number(row.submitted_count)])
  );

  const threshold = redAmountThreshold();
  const now = Date.now();

  return rows.map((row) => {
    const verification = toVerification(verifications.get(row.report_id));
    const waitingHours = Math.max(
      0,
      (now - new Date(row.step_started_at).getTime()) / (60 * 60 * 1000)
    );
    const { risk, reasons } = deriveApprovalListRisk({
      verification,
      amount: Number(row.total_amount),
      waitingHours,
      recentRejections: rejections.get(row.user_id) ?? 0,
      isFirstOrder: (submittedCounts.get(row.user_id) ?? 1) <= 1,
      redAmountThreshold: threshold,
    });

    return {
      id: row.id,
      reportId: row.report_id,
      step: row.step,
      approverId: row.approver_id,
      stepStartedAt: row.step_started_at,
      result: row.result,
      serialNo: row.serial_no,
      title: row.title,
      totalAmount: Number(row.total_amount),
      userId: row.user_id,
      applicantName: row.applicant_name,
      department: row.department,
      waitingHours: Math.round(waitingHours * 10) / 10,
      risk,
      riskReasons: reasons,
      verificationStatus: verification.status,
    };
  });
}

export async function computeReportListRisk(
  reportId: string
): Promise<ApprovalListRisk | undefined> {
  const { rows } = await pool.query(
    `SELECT ar.report_id, ar.step_started_at, er.user_id, er.total_amount
       FROM approval_records ar
       JOIN expense_reports er ON er.id = ar.report_id
      WHERE ar.report_id = $1 AND ar.result = 'pending'
      ORDER BY ar.step
      LIMIT 1`,
    [reportId]
  );
  if (rows.length === 0) return undefined;
  const [enriched] = await enrichPendingApprovals(rows);
  return enriched?.risk;
}

export type PendingFilters = {
  department?: string;
  risk?: ApprovalListRisk;
  amountMin?: number;
  amountMax?: number;
  waitingMoreThan?: number;
  sort?: 'oldest' | 'amount' | 'risk';
};

const RISK_ORDER: Record<ApprovalListRisk, number> = { red: 0, yellow: 1, green: 2 };

export function filterAndSortPending(
  items: PendingApproval[],
  filters: PendingFilters
): PendingApproval[] {
  let result = items;
  if (filters.department) result = result.filter((item) => item.department === filters.department);
  if (filters.risk) result = result.filter((item) => item.risk === filters.risk);
  if (filters.amountMin !== undefined) {
    result = result.filter((item) => item.totalAmount >= filters.amountMin!);
  }
  if (filters.amountMax !== undefined) {
    result = result.filter((item) => item.totalAmount <= filters.amountMax!);
  }
  if (filters.waitingMoreThan !== undefined) {
    result = result.filter((item) => item.waitingHours >= filters.waitingMoreThan!);
  }

  if (!filters.sort) return result;

  const sorted = [...result];
  if (filters.sort === 'amount') {
    sorted.sort((a, b) => b.totalAmount - a.totalAmount);
  } else if (filters.sort === 'risk') {
    sorted.sort(
      (a, b) => RISK_ORDER[a.risk] - RISK_ORDER[b.risk] || b.waitingHours - a.waitingHours
    );
  } else {
    sorted.sort(
      (a, b) => new Date(a.stepStartedAt).getTime() - new Date(b.stepStartedAt).getTime()
    );
  }
  return sorted;
}
