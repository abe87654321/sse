import type { PolicyCheckResult } from '@sse/shared';
import { evaluatePolicies } from '@sse/core';
import { PgExpensePolicyRepo, pool } from '@sse/db';

let policyRepo: PgExpensePolicyRepo | undefined;
function getPolicyRepo(): PgExpensePolicyRepo {
  if (!policyRepo) policyRepo = new PgExpensePolicyRepo();
  return policyRepo;
}

function degraded(): PolicyCheckResult {
  return { status: 'pass', checks: [], policyVersions: [], degraded: true };
}

export async function runPolicyCheck(reportId: string): Promise<PolicyCheckResult> {
  if (process.env.POLICY_PRECHECK !== 'true') return degraded();

  try {
    const { rows: reportRows } = await pool.query(
      'SELECT id, user_id FROM expense_reports WHERE id = $1',
      [reportId]
    );
    if (reportRows.length === 0) return degraded();
    const report = reportRows[0];

    const { rows: itemRows } = await pool.query(
      `SELECT id, category_id, amount, expense_date, description
         FROM expense_items
        WHERE report_id = $1
        ORDER BY expense_date`,
      [reportId]
    );

    const itemIds = itemRows.map((row) => row.id);
    let invoicedItemIds = new Set<string>();
    if (itemIds.length > 0) {
      const { rows: invoiceRows } = await pool.query(
        'SELECT DISTINCT item_id FROM invoices WHERE item_id = ANY($1)',
        [itemIds]
      );
      invoicedItemIds = new Set(invoiceRows.map((row) => row.item_id));
    }

    const { rows: userRows } = await pool.query(
      'SELECT department_id FROM users WHERE id = $1',
      [report.user_id]
    );
    const departmentId = userRows[0]?.department_id ?? null;

    const asOf = new Date().toISOString().slice(0, 10);
    const policies = await getPolicyRepo().listActive(asOf);
    if (policies.length === 0) return degraded();

    return evaluatePolicies({
      policies,
      departmentId,
      items: itemRows.map((row) => ({
        id: row.id,
        categoryId: row.category_id,
        amount: Number(row.amount),
        expenseDate:
          row.expense_date instanceof Date
            ? row.expense_date.toISOString().slice(0, 10)
            : row.expense_date,
        description: row.description,
        hasInvoice: invoicedItemIds.has(row.id),
      })),
    });
  } catch {
    return degraded();
  }
}
