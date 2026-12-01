import {
  buildEmployeeExpenseFilter,
  buildExpenseOrderBy,
} from '../repositories/expense-query-sql';

describe('buildEmployeeExpenseFilter', () => {
  it('always scopes to the employee', () => {
    expect(buildEmployeeExpenseFilter('u1', {})).toEqual({
      sql: 'WHERE er.user_id = $1',
      values: ['u1'],
    });
  });

  it('combines date, status, keyword, category, and amount filters', () => {
    const fragment = buildEmployeeExpenseFilter('u1', {
      dateFrom: '2026-11-01',
      dateTo: '2026-11-30',
      status: 'pending',
      keyword: '机场',
      categoryId: 'c-transport',
      amountMin: 10,
      amountMax: 500,
    });

    expect(fragment.sql).toBe(
      'WHERE er.user_id = $1 AND er.created_at >= $2 AND er.created_at <= $3 ' +
        'AND er.status = $4 AND (er.serial_no ILIKE $5 OR er.title ILIKE $5) ' +
        'AND er.id IN (SELECT ei.report_id FROM expense_items ei WHERE ' +
        'ei.category_id = $6 AND ei.amount >= $7 AND ei.amount <= $8)',
    );
    expect(fragment.values).toEqual([
      'u1',
      '2026-11-01',
      '2026-11-30',
      'pending',
      '%机场%',
      'c-transport',
      10,
      500,
    ]);
  });

  it('ignores an empty keyword', () => {
    const fragment = buildEmployeeExpenseFilter('u1', { keyword: '   ' });
    expect(fragment.sql).toBe('WHERE er.user_id = $1');
  });
});

describe('buildExpenseOrderBy', () => {
  it('defaults to newest first', () => {
    expect(buildExpenseOrderBy({})).toBe('ORDER BY er.created_at DESC');
  });

  it('supports amount ascending and createdAt ascending', () => {
    expect(buildExpenseOrderBy({ sortBy: 'amount', sortOrder: 'asc' })).toBe(
      'ORDER BY er.total_amount ASC',
    );
    expect(buildExpenseOrderBy({ sortBy: 'createdAt', sortOrder: 'asc' })).toBe(
      'ORDER BY er.created_at ASC',
    );
  });

  it('rejects unknown sort columns by falling back to created_at', () => {
    expect(buildExpenseOrderBy({ sortBy: 'drop table' as any, sortOrder: 'desc' })).toBe(
      'ORDER BY er.created_at DESC',
    );
  });
});
