import { loadCaptureCatalog } from '../services/capture-catalog';

function fakeDb(rowsBySql: Array<{ match: string; rows: any[] }>) {
  return {
    query: jest.fn(async (sql: string) => {
      const match = rowsBySql.find((entry) => sql.includes(entry.match));
      return { rows: match?.rows ?? [] };
    }),
  };
}

describe('loadCaptureCatalog', () => {
  it('groups aliases by category and builds prompt categories', async () => {
    const db = fakeDb([
      {
        match: 'FROM expense_categories',
        rows: [
          { id: 'c1', name: '交通', parent_id: null, is_active: true },
          { id: 'c2', name: '住宿', parent_id: null, is_active: true },
        ],
      },
      {
        match: 'FROM expense_category_aliases',
        rows: [
          { category_id: 'c1', alias: '打车', weight: '1.00' },
          { category_id: 'c1', alias: '高铁', weight: '1.00' },
          { category_id: 'c2', alias: '酒店', weight: '1.00' },
        ],
      },
    ]);

    const catalog = await loadCaptureCatalog(db as any);

    expect(catalog.categories).toEqual([
      { id: 'c1', name: '交通', parentId: null, isActive: true },
      { id: 'c2', name: '住宿', parentId: null, isActive: true },
    ]);
    expect(catalog.aliases).toHaveLength(3);
    expect(catalog.promptCategories).toEqual([
      { name: '交通', aliases: ['打车', '高铁'] },
      { name: '住宿', aliases: ['酒店'] },
    ]);
  });
});
