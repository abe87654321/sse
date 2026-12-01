import type { ExpenseQuery } from '@sse/core';

export interface SqlFragment {
  sql: string;
  values: any[];
}

export function buildEmployeeExpenseFilter(
  userId: string,
  query: ExpenseQuery,
): SqlFragment {
  const conditions: string[] = ['er.user_id = $1'];
  const values: any[] = [userId];

  if (query.dateFrom) {
    values.push(query.dateFrom);
    conditions.push(`er.created_at >= $${values.length}`);
  }
  if (query.dateTo) {
    values.push(query.dateTo);
    conditions.push(`er.created_at <= $${values.length}`);
  }
  if (query.status) {
    values.push(query.status);
    conditions.push(`er.status = $${values.length}`);
  }
  if (query.keyword && query.keyword.trim()) {
    values.push(`%${query.keyword.trim()}%`);
    conditions.push(`(er.serial_no ILIKE $${values.length} OR er.title ILIKE $${values.length})`);
  }
  if (
    query.categoryId ||
    query.amountMin !== undefined ||
    query.amountMax !== undefined
  ) {
    const itemConditions: string[] = [];
    if (query.categoryId) {
      values.push(query.categoryId);
      itemConditions.push(`ei.category_id = $${values.length}`);
    }
    if (query.amountMin !== undefined) {
      values.push(query.amountMin);
      itemConditions.push(`ei.amount >= $${values.length}`);
    }
    if (query.amountMax !== undefined) {
      values.push(query.amountMax);
      itemConditions.push(`ei.amount <= $${values.length}`);
    }
    conditions.push(
      `er.id IN (SELECT ei.report_id FROM expense_items ei WHERE ${itemConditions.join(' AND ')})`,
    );
  }

  return { sql: `WHERE ${conditions.join(' AND ')}`, values };
}

const SORT_COLUMNS: Record<string, string> = {
  createdAt: 'er.created_at',
  amount: 'er.total_amount',
};

export function buildExpenseOrderBy(
  query: Pick<ExpenseQuery, 'sortBy' | 'sortOrder'>,
): string {
  const column = SORT_COLUMNS[query.sortBy ?? ''] ?? 'er.created_at';
  const direction = query.sortOrder === 'asc' ? 'ASC' : 'DESC';
  return `ORDER BY ${column} ${direction}`;
}
