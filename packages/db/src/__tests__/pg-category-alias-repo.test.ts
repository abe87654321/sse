import { PgCategoryAliasRepo } from '../repositories/pg-category-alias-repo';
import type { Queryable } from '../transaction';

function fakeDb(handler: (sql: string, params?: any[]) => any): {
  db: Queryable;
  query: jest.Mock;
} {
  const query = jest.fn().mockImplementation(handler);
  return { db: { query } as unknown as Queryable, query };
}

describe('PgCategoryAliasRepo', () => {
  it('lists all aliases with snake_case mapped to camelCase', async () => {
    const { db } = fakeDb(() => ({
      rows: [
        {
          id: 'a1',
          category_id: 'c1',
          alias: '打车',
          source: 'seed',
          weight: '1.00',
          created_at: new Date('2026-11-30T00:00:00Z'),
        },
      ],
    }));
    const repo = new PgCategoryAliasRepo();
    const aliases = await repo.listAll(db);
    expect(aliases).toEqual([
      expect.objectContaining({ categoryId: 'c1', alias: '打车', weight: 1 }),
    ]);
  });

  it('learns an alias only when the category name exists', async () => {
    const calls: Array<{ sql: string; params?: any[] }> = [];
    const { db } = fakeDb((sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('SELECT id FROM expense_categories')) {
        return { rows: [{ id: 'cat-transport' }] };
      }
      return { rows: [] };
    });
    const repo = new PgCategoryAliasRepo();

    await repo.learnAlias('交通', ' 快车 ', db);

    expect(calls).toHaveLength(2);
    expect(calls[1].sql).toContain('INSERT INTO expense_category_aliases');
    expect(calls[1].params).toEqual(['cat-transport', '快车']);
  });

  it('does nothing when the accepted category is unknown', async () => {
    const { db, query } = fakeDb(() => ({ rows: [] }));
    const repo = new PgCategoryAliasRepo();
    await repo.learnAlias('不存在的类别', '别名', db);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
