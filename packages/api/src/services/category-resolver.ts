export interface CategoryRow {
  id: string;
  name: string;
  parentId?: string | null;
  isActive?: boolean;
}

export interface CategoryAliasRow {
  categoryId: string;
  alias: string;
  weight?: number;
}

export interface CategoryResolution {
  categoryId: string | null;
  categoryName: string;
  matchedBy: 'name' | 'alias' | 'none';
  warning?: 'CATEGORY_UNKNOWN';
}

export function normalizeCategoryText(value: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

function unknownCategory(): CategoryResolution {
  return {
    categoryId: null,
    categoryName: '其他',
    matchedBy: 'none',
    warning: 'CATEGORY_UNKNOWN',
  };
}

export function resolveCategory(
  rawName: string | null | undefined,
  categories: CategoryRow[],
  aliases: CategoryAliasRow[],
): CategoryResolution {
  const target = normalizeCategoryText(rawName ?? '');
  if (!target) return unknownCategory();

  const active = categories.filter((category) => category.isActive !== false);

  const byName = active.find(
    (category) => normalizeCategoryText(category.name) === target,
  );
  if (byName) {
    return { categoryId: byName.id, categoryName: byName.name, matchedBy: 'name' };
  }

  const alias = aliases
    .filter((entry) => normalizeCategoryText(entry.alias) === target)
    .sort((a, b) => (b.weight ?? 1) - (a.weight ?? 1))[0];
  if (alias) {
    const category = active.find((entry) => entry.id === alias.categoryId);
    if (category) {
      return {
        categoryId: category.id,
        categoryName: category.name,
        matchedBy: 'alias',
      };
    }
  }

  return unknownCategory();
}
