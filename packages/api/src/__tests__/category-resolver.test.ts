import { normalizeCategoryText, resolveCategory } from '../services/category-resolver';

const categories = [
  { id: 'c-transport', name: '交通', isActive: true },
  { id: 'c-hotel', name: '住宿', isActive: true },
  { id: 'c-old', name: '旧类别', isActive: false },
];
const aliases = [
  { categoryId: 'c-transport', alias: '打车', weight: 1 },
  { categoryId: 'c-hotel', alias: '酒店', weight: 1 },
  { categoryId: 'c-old', alias: '老别名', weight: 1 },
];

describe('resolveCategory', () => {
  it('normalizes case and whitespace', () => {
    expect(normalizeCategoryText(' 打 车 ')).toBe('打车');
  });

  it('matches an exact active category name', () => {
    expect(resolveCategory('交通', categories, aliases)).toEqual({
      categoryId: 'c-transport',
      categoryName: '交通',
      matchedBy: 'name',
    });
  });

  it('matches an alias to its active category', () => {
    expect(resolveCategory(' 酒店 ', categories, aliases)).toMatchObject({
      categoryId: 'c-hotel',
      categoryName: '住宿',
      matchedBy: 'alias',
    });
  });

  it('returns null + CATEGORY_UNKNOWN for unknown categories', () => {
    expect(resolveCategory('宠物寄养', categories, aliases)).toEqual({
      categoryId: null,
      categoryName: '其他',
      matchedBy: 'none',
      warning: 'CATEGORY_UNKNOWN',
    });
  });

  it('ignores aliases that point to inactive categories', () => {
    expect(resolveCategory('老别名', categories, aliases).categoryId).toBeNull();
  });

  it('never returns a hardcoded UUID for empty input', () => {
    expect(resolveCategory('', categories, aliases).categoryId).toBeNull();
  });
});
