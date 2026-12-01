import type { ExpenseCategoryAlias } from '@sse/shared';
import { pool } from '../connection';
import type { Queryable } from '../transaction';

const COLUMNS = `id, category_id, alias, source, weight, created_at`;

function mapAlias(row: any): ExpenseCategoryAlias {
  return {
    id: row.id,
    categoryId: row.category_id,
    alias: row.alias,
    source: row.source,
    weight: Number(row.weight),
    createdAt: row.created_at,
  };
}

export class PgCategoryAliasRepo {
  async listAll(db: Queryable = pool): Promise<ExpenseCategoryAlias[]> {
    const { rows } = await db.query(
      `SELECT ${COLUMNS} FROM expense_category_aliases ORDER BY category_id, alias`,
    );
    return rows.map(mapAlias);
  }

  async learnAlias(
    acceptedCategoryName: string,
    alias: string,
    db: Queryable = pool,
  ): Promise<void> {
    const trimmed = String(alias || '').trim();
    if (!trimmed) return;

    const { rows } = await db.query(
      `SELECT id FROM expense_categories WHERE lower(name) = lower($1) AND is_active = true LIMIT 1`,
      [acceptedCategoryName],
    );
    if (rows.length === 0) return;

    await db.query(
      `INSERT INTO expense_category_aliases (category_id, alias, source, weight)
       VALUES ($1, $2, 'learned', 1.0)
       ON CONFLICT (category_id, alias)
       DO UPDATE SET weight = LEAST(expense_category_aliases.weight + 0.1, 5.0)`,
      [rows[0].id, trimmed],
    );
  }
}
