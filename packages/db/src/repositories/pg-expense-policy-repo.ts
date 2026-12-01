import type { ExpensePolicy } from '@sse/shared';
import { pool } from '../connection';
import type { Queryable } from '../transaction';

const COLUMNS = `id, name, scope, scope_id, rule_type, params, severity, version,
  effective_from, effective_to, is_active`;

function mapPolicy(row: any): ExpensePolicy {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    scopeId: row.scope_id ?? null,
    ruleType: row.rule_type,
    params: row.params ?? {},
    severity: row.severity,
    version: Number(row.version),
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to ?? null,
    isActive: row.is_active,
  };
}

export class PgExpensePolicyRepo {
  async listActive(asOf: string, db: Queryable = pool): Promise<ExpensePolicy[]> {
    const { rows } = await db.query(
      `SELECT ${COLUMNS}
         FROM expense_policies
        WHERE is_active = true
          AND effective_from <= $1
          AND (effective_to IS NULL OR effective_to >= $1)
        ORDER BY scope, rule_type, version DESC`,
      [asOf]
    );
    return rows.map(mapPolicy);
  }

  async listAll(db: Queryable = pool): Promise<ExpensePolicy[]> {
    const { rows } = await db.query(
      `SELECT ${COLUMNS}
         FROM expense_policies
        ORDER BY effective_from DESC, rule_type`,
    );
    return rows.map(mapPolicy);
  }
}
