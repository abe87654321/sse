import { pool } from '@sse/db';
import type { Queryable } from '@sse/db';
import type { PromptCategory } from '@sse/ai';
import type { CategoryAliasRow, CategoryRow } from './category-resolver';

export interface CaptureCatalog {
  categories: CategoryRow[];
  aliases: CategoryAliasRow[];
  promptCategories: PromptCategory[];
}

export async function loadCaptureCatalog(db: Queryable = pool): Promise<CaptureCatalog> {
  const [categoryResult, aliasResult] = await Promise.all([
    db.query(
      `SELECT id, name, parent_id, is_active
         FROM expense_categories
        WHERE is_active = true
        ORDER BY sort_order, name`,
    ),
    db.query(
      `SELECT category_id, alias, weight
         FROM expense_category_aliases
        ORDER BY weight DESC, alias`,
    ),
  ]);

  const categories: CategoryRow[] = categoryResult.rows.map((row: any) => ({
    id: row.id,
    name: row.name,
    parentId: row.parent_id ?? null,
    isActive: row.is_active !== false,
  }));

  const aliases: CategoryAliasRow[] = aliasResult.rows.map((row: any) => ({
    categoryId: row.category_id,
    alias: row.alias,
    weight: Number(row.weight),
  }));

  const aliasesByCategory = new Map<string, string[]>();
  for (const alias of aliases) {
    const list = aliasesByCategory.get(alias.categoryId) ?? [];
    list.push(alias.alias);
    aliasesByCategory.set(alias.categoryId, list);
  }

  const promptCategories: PromptCategory[] = categories.map((category) => ({
    name: category.name,
    aliases: aliasesByCategory.get(category.id) ?? [],
  }));

  return { categories, aliases, promptCategories };
}
