import { PgExpensePolicyRepo } from '../repositories/pg-expense-policy-repo';
import type { Queryable } from '../transaction';

function fakeDb(handler: (sql: string, params?: any[]) => any): {
  db: Queryable;
  query: jest.Mock;
} {
  const query = jest.fn().mockImplementation(handler);
  return { db: { query } as unknown as Queryable, query };
}

const row = {
  id: 'p1',
  name: '单笔上限',
  scope: 'global',
  scope_id: null,
  rule_type: 'single_limit',
  params: { amount: 3000 },
  severity: 'blocking',
  version: '2',
  effective_from: '2026-01-01',
  effective_to: null,
  is_active: true,
};

describe('PgExpensePolicyRepo', () => {
  it('maps active policies to camelCase and parses the version', async () => {
    const { db } = fakeDb(() => ({ rows: [row] }));
    const repo = new PgExpensePolicyRepo();

    const policies = await repo.listActive('2026-12-01', db);

    expect(policies).toEqual([
      expect.objectContaining({
        id: 'p1',
        scope: 'global',
        scopeId: null,
        ruleType: 'single_limit',
        params: { amount: 3000 },
        severity: 'blocking',
        version: 2,
        effectiveFrom: '2026-01-01',
        effectiveTo: null,
        isActive: true,
      }),
    ]);
  });

  it('filters by the as-of date and active flag', async () => {
    const { db, query } = fakeDb(() => ({ rows: [] }));
    const repo = new PgExpensePolicyRepo();

    await repo.listActive('2026-12-01', db);

    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('is_active = true');
    expect(sql).toContain('effective_from <= $1');
    expect(sql).toContain('effective_to IS NULL OR effective_to >= $1');
    expect(params).toEqual(['2026-12-01']);
  });
});
