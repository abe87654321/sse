# Stage B4: Employee Expense List Filters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let employees filter, sort, and page their expense list (date range, status, category, amount range, keyword, sort) by completing the existing `GET /expenses` contract in `findManyByUser` and wiring a filter bar into `ExpenseList.vue`.

**Architecture:** Extract the employee SQL predicate and the allowed sort mapping into pure, testable helpers in `@sse/db`. The route already parses most query params; add `sortBy`/`sortOrder` with whitelisting. The Web builds request params in a pure utility and uses it from `ExpenseList.vue`; no new API endpoint or migration.

**Tech Stack:** TypeScript, Express 4, PostgreSQL, Jest + ts-jest, Vue 3 + Vitest.

**Ordering:** Independent of B1/B2/B3; can run in parallel once the branch base is current.

---

## File Structure

- Create: `packages/db/src/repositories/expense-query-sql.ts`
- Modify: `packages/db/src/repositories/pg-expense-repo.ts`
- Modify: `packages/core/src/ports/iexpense-repo.ts`
- Modify: `packages/api/src/routes/expenses.ts`
- Create: `packages/web/src/utils/expense-list-query.ts`
- Modify: `packages/web/src/pages/ExpenseList.vue`
- Test: `packages/db/src/__tests__/expense-query-sql.test.ts`
- Test: `packages/web/src/utils/__tests__/expense-list-query.test.ts`

---

### Task 1: Extend `ExpenseQuery` with sorting

**Files:**
- Modify: `packages/core/src/ports/iexpense-repo.ts`

- [ ] **Step 1: Add the sort fields**

In `packages/core/src/ports/iexpense-repo.ts`, change `ExpenseQuery` to:

```typescript
export interface ExpenseQuery {
  dateFrom?: string;
  dateTo?: string;
  applicantId?: string;
  status?: string;
  categoryId?: string;
  amountMin?: number;
  amountMax?: number;
  keyword?: string;
  page?: number;
  pageSize?: number;
  sortBy?: 'createdAt' | 'amount';
  sortOrder?: 'asc' | 'desc';
}
```

- [ ] **Step 2: Build the core package**

Run:
```bash
pnpm --filter @sse/core build
```
Expected: build succeeds.

- [ ] **Step 3: Commit**

```bash
git add packages/core/src/ports/iexpense-repo.ts
git commit -m "feat(core): add expense list sorting fields"
```

---

### Task 2: Pure SQL fragments for employee lists

**Files:**
- Create: `packages/db/src/repositories/expense-query-sql.ts`
- Test: `packages/db/src/__tests__/expense-query-sql.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/db/src/__tests__/expense-query-sql.test.ts`:

```typescript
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/db test -- expense-query-sql.test.ts
```
Expected: FAIL with missing module.

- [ ] **Step 3: Implement the helpers**

Create `packages/db/src/repositories/expense-query-sql.ts`:

```typescript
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/db test -- expense-query-sql.test.ts
```
Expected: PASS — 6 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/db/src/repositories/expense-query-sql.ts packages/db/src/__tests__/expense-query-sql.test.ts
git commit -m "feat(db): add employee expense filter and sort SQL helpers"
```

---

### Task 3: Use the helpers in `PgExpenseRepo`

**Files:**
- Modify: `packages/db/src/repositories/pg-expense-repo.ts`

- [ ] **Step 1: Import the helpers**

At the top of `packages/db/src/repositories/pg-expense-repo.ts`, add:

```typescript
import {
  buildEmployeeExpenseFilter,
  buildExpenseOrderBy,
} from './expense-query-sql';
```

- [ ] **Step 2: Replace `findManyByUser`**

Replace the whole `findManyByUser` method with:

```typescript
  async findManyByUser(userId: string, query: ExpenseQuery): Promise<{ results: ExpenseReport[]; total: number }> {
    const filter = buildEmployeeExpenseFilter(userId, query);
    const page = query.page || 1;
    const pageSize = query.pageSize || 20;
    const offset = (page - 1) * pageSize;
    const orderBy = buildExpenseOrderBy(query);

    const limitParam = filter.values.length + 1;
    const offsetParam = filter.values.length + 2;

    const [dataRes, countRes] = await Promise.all([
      pool.query(
        `SELECT er.*, u.name AS applicant_name, ${CATEGORY_NAMES_SQL} AS category_names
           FROM expense_reports er
           JOIN users u ON u.id = er.user_id
          ${filter.sql}
          ${orderBy}
          LIMIT $${limitParam} OFFSET $${offsetParam}`,
        [...filter.values, pageSize, offset],
      ),
      pool.query(
        `SELECT COUNT(*) FROM expense_reports er ${filter.sql}`,
        filter.values,
      ),
    ]);

    return {
      results: dataRes.rows.map(mapReport),
      total: parseInt(countRes.rows[0].count, 10),
    };
  }
```

- [ ] **Step 3: Add sorting to `findMany`**

In `findMany`, replace:

```typescript
          ORDER BY er.created_at DESC LIMIT $${idx++} OFFSET $${idx++}`,
        [...values, pageSize, offset]
```

with:

```typescript
          ${buildExpenseOrderBy(query)}
          LIMIT $${idx++} OFFSET $${idx++}`,
        [...values, pageSize, offset]
```

- [ ] **Step 4: Build and run the DB tests**

Run:
```bash
pnpm --filter @sse/db build
pnpm --filter @sse/db test
```
Expected: build succeeds; all DB tests pass (including the new SQL helper tests).

- [ ] **Step 5: Commit**

```bash
git add packages/db/src/repositories/pg-expense-repo.ts
git commit -m "feat(db): apply employee filters and sorting to expense queries"
```

---

### Task 4: Pass sort parameters through the route

**Files:**
- Modify: `packages/api/src/routes/expenses.ts`

- [ ] **Step 1: Add sort parsing**

In `packages/api/src/routes/expenses.ts`, inside `router.get('/')`, extend the `query` object:

```typescript
    const query: ExpenseQuery = {
      dateFrom: req.query.dateFrom as string | undefined,
      dateTo: req.query.dateTo as string | undefined,
      applicantId: req.query.applicantId as string | undefined,
      status: req.query.status as string | undefined,
      categoryId: req.query.categoryId as string | undefined,
      amountMin: req.query.amountMin ? Number(req.query.amountMin) : undefined,
      amountMax: req.query.amountMax ? Number(req.query.amountMax) : undefined,
      keyword: req.query.keyword as string | undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : 20,
      sortBy: req.query.sortBy === 'amount' ? 'amount' : req.query.sortBy === 'createdAt' ? 'createdAt' : undefined,
      sortOrder: req.query.sortOrder === 'asc' ? 'asc' : req.query.sortOrder === 'desc' ? 'desc' : undefined,
    };
```

- [ ] **Step 2: Route employees through `findManyByUser`**

The web employee path currently sets `query.applicantId = userId` and calls `findMany` (which already supports category/amount filters). Switch it to the dedicated employee query so the new helper is the single implementation. In `router.get('/')`, replace:

```typescript
    } else {
      query.applicantId = userId;
      result = await expenseRepo.findMany(query);
    }
```

with:

```typescript
    } else {
      result = await expenseRepo.findManyByUser(userId, query);
    }
```

- [ ] **Step 3: Build and run the API tests**

Run:
```bash
pnpm --filter @sse/api build
pnpm --filter @sse/api test
```
Expected: build and tests succeed.

- [ ] **Step 4: Commit**

```bash
git add packages/api/src/routes/expenses.ts
git commit -m "feat(api): accept expense list sort parameters"
```

---

### Task 5: Web query-param utility

**Files:**
- Create: `packages/web/src/utils/expense-list-query.ts`
- Test: `packages/web/src/utils/__tests__/expense-list-query.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/web/src/utils/__tests__/expense-list-query.test.ts`:

```typescript
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_EXPENSE_LIST_FILTERS,
  buildExpenseListParams,
} from '../expense-list-query'

describe('buildExpenseListParams', () => {
  it('sends only page and page size by default', () => {
    expect(buildExpenseListParams(DEFAULT_EXPENSE_LIST_FILTERS, 1, 20)).toEqual({
      page: 1,
      pageSize: 20,
      sortBy: 'createdAt',
      sortOrder: 'desc',
    })
  })

  it('includes populated filters and numeric amounts', () => {
    expect(
      buildExpenseListParams(
        {
          status: 'pending',
          keyword: ' 机场 ',
          dateFrom: '2026-11-01',
          dateTo: '2026-11-30',
          categoryId: 'c1',
          amountMin: '10',
          amountMax: '500',
          sortBy: 'amount',
          sortOrder: 'asc',
        },
        2,
        50,
      ),
    ).toEqual({
      page: 2,
      pageSize: 50,
      status: 'pending',
      keyword: '机场',
      dateFrom: '2026-11-01',
      dateTo: '2026-11-30',
      categoryId: 'c1',
      amountMin: 10,
      amountMax: 500,
      sortBy: 'amount',
      sortOrder: 'asc',
    })
  })

  it('drops invalid amount input', () => {
    const params = buildExpenseListParams(
      { ...DEFAULT_EXPENSE_LIST_FILTERS, amountMin: 'abc', amountMax: '-5' },
      1,
      20,
    )
    expect(params.amountMin).toBeUndefined()
    expect(params.amountMax).toBeUndefined()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/web test -- expense-list-query.test.ts
```
Expected: FAIL with missing module.

- [ ] **Step 3: Implement the utility**

Create `packages/web/src/utils/expense-list-query.ts`:

```typescript
export type ExpenseSortBy = 'createdAt' | 'amount'
export type ExpenseSortOrder = 'asc' | 'desc'

export interface ExpenseListFilters {
  status: string
  keyword: string
  dateFrom: string
  dateTo: string
  categoryId: string
  amountMin: string
  amountMax: string
  sortBy: ExpenseSortBy
  sortOrder: ExpenseSortOrder
}

export const DEFAULT_EXPENSE_LIST_FILTERS: ExpenseListFilters = {
  status: '',
  keyword: '',
  dateFrom: '',
  dateTo: '',
  categoryId: '',
  amountMin: '',
  amountMax: '',
  sortBy: 'createdAt',
  sortOrder: 'desc',
}

export type ExpenseListParams = Record<string, string | number>

function numeric(value: string): number | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const number = Number(trimmed)
  return Number.isFinite(number) && number >= 0 ? number : undefined
}

export function buildExpenseListParams(
  filters: ExpenseListFilters,
  page: number,
  pageSize: number,
): ExpenseListParams {
  const params: ExpenseListParams = {
    page,
    pageSize,
    sortBy: filters.sortBy,
    sortOrder: filters.sortOrder,
  }

  if (filters.status) params.status = filters.status
  if (filters.keyword.trim()) params.keyword = filters.keyword.trim()
  if (filters.dateFrom) params.dateFrom = filters.dateFrom
  if (filters.dateTo) params.dateTo = filters.dateTo
  if (filters.categoryId) params.categoryId = filters.categoryId

  const amountMin = numeric(filters.amountMin)
  if (amountMin !== undefined) params.amountMin = amountMin
  const amountMax = numeric(filters.amountMax)
  if (amountMax !== undefined) params.amountMax = amountMax

  return params
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/web test -- expense-list-query.test.ts
```
Expected: PASS — 3 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/utils/expense-list-query.ts packages/web/src/utils/__tests__/expense-list-query.test.ts
git commit -m "feat(web): add expense list query builder"
```

---

### Task 6: Add the filter bar to `ExpenseList.vue`

**Files:**
- Modify: `packages/web/src/pages/ExpenseList.vue`

- [ ] **Step 1: Extend the toolbar template**

Replace the existing `<div class="toolbar">...</div>` (lines 3–20) with:

```html
    <div class="toolbar toolbar-filters">
      <select v-model="filters.status" class="filter-select" aria-label="状态">
        <option value="">全部状态</option>
        <option value="draft">草稿</option>
        <option value="pending">待审批</option>
        <option value="approved">已通过</option>
        <option value="rejected">已驳回</option>
        <option value="paid">已付款</option>
      </select>

      <select v-model="filters.categoryId" class="filter-select" aria-label="类别">
        <option value="">全部类别</option>
        <option v-for="category in categories" :key="category.id" :value="category.id">
          {{ category.name }}
        </option>
      </select>

      <input v-model="filters.dateFrom" type="date" class="filter-date" aria-label="开始日期" />
      <span class="filter-dash">–</span>
      <input v-model="filters.dateTo" type="date" class="filter-date" aria-label="结束日期" />

      <input
        v-model="filters.amountMin"
        type="number"
        min="0"
        step="0.01"
        class="filter-amount"
        placeholder="最低金额"
        aria-label="最低金额"
      />
      <span class="filter-dash">–</span>
      <input
        v-model="filters.amountMax"
        type="number"
        min="0"
        step="0.01"
        class="filter-amount"
        placeholder="最高金额"
        aria-label="最高金额"
      />

      <input v-model="filters.keyword" type="text" placeholder="搜索编号或标题..." class="search-input" />

      <select v-model="filters.sortBy" class="filter-select" aria-label="排序字段">
        <option value="createdAt">按提交时间</option>
        <option value="amount">按金额</option>
      </select>
      <select v-model="filters.sortOrder" class="filter-select" aria-label="排序方向">
        <option value="desc">从大到小 / 从新到旧</option>
        <option value="asc">从小到大 / 从旧到新</option>
      </select>

      <button type="button" class="btn-secondary btn-sm" @click="resetFilters">清除筛选</button>

      <div class="toolbar-spacer"></div>
      <button class="btn-primary" @click="$router.push('/expenses/new')">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
        </svg>
        新建报销
      </button>
    </div>
```

- [ ] **Step 2: Replace the script setup block**

Replace the entire `<script setup lang="ts">...</script>` block (lines 103–168) with:

```vue
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import api from '../api/index'
import {
  DEFAULT_EXPENSE_LIST_FILTERS,
  buildExpenseListParams,
} from '../utils/expense-list-query'

const statusLabels: Record<string, string> = {
  draft: '草稿', pending: '待审批', approved: '已通过', rejected: '已驳回', paid: '已付款',
}

const filters = reactive({ ...DEFAULT_EXPENSE_LIST_FILTERS })
const categories = ref<Array<{ id: string; name: string }>>([])
const page = ref(1)
const pageSize = 20
const total = ref(0)
const loading = ref(false)
const expenses = ref<any[]>([])

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)))

const pageNumbers = computed(() => {
  const last = totalPages.value
  if (last <= 7) return Array.from({ length: last }, (_, i) => i + 1)
  const start = Math.max(1, Math.min(page.value - 3, last - 6))
  return Array.from({ length: 7 }, (_, i) => start + i)
})

let searchTimer: ReturnType<typeof setTimeout> | null = null

async function fetchExpenses() {
  loading.value = true
  try {
    const res = await api.get('/expenses', {
      params: buildExpenseListParams(filters, page.value, pageSize),
    })
    expenses.value = res.data.results || []
    total.value = res.data.total || 0
  } catch {
    expenses.value = []
    total.value = 0
  } finally {
    loading.value = false
  }
}

async function loadCategories() {
  try {
    const res = await api.get('/categories')
    categories.value = res.data || []
  } catch {
    categories.value = []
  }
}

function scheduleFetch() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(fetchExpenses, 250)
}

function goToPage(next: number) {
  if (next < 1 || next > totalPages.value || next === page.value) return
  page.value = next
  fetchExpenses()
}

function resetFilters() {
  Object.assign(filters, DEFAULT_EXPENSE_LIST_FILTERS)
  page.value = 1
  fetchExpenses()
}

watch(
  () => [
    filters.status,
    filters.categoryId,
    filters.dateFrom,
    filters.dateTo,
    filters.amountMin,
    filters.amountMax,
    filters.sortBy,
    filters.sortOrder,
  ],
  () => {
    page.value = 1
    fetchExpenses()
  },
)

watch(
  () => filters.keyword,
  () => {
    page.value = 1
    scheduleFetch()
  },
)

onMounted(() => {
  void loadCategories()
  void fetchExpenses()
})

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})
</script>
```

- [ ] **Step 3: Add filter styles**

Append inside the existing `<style scoped>` block:

```css
.toolbar-filters { flex-wrap: wrap; }
.filter-date,
.filter-amount { width: auto; min-width: 130px; }
.filter-amount { min-width: 100px; }
.filter-dash { color: var(--text-muted); font-size: 0.8rem; }

@media (max-width: 900px) {
  .toolbar-filters { gap: 8px; }
  .toolbar-filters .filter-select,
  .toolbar-filters .filter-date,
  .toolbar-filters .filter-amount,
  .toolbar-filters .search-input { flex: 1 1 45%; width: auto; min-width: 0; }
  .filter-dash { display: none; }
}
```

- [ ] **Step 4: Build and run the web tests**

Run:
```bash
pnpm --filter @sse/web build
pnpm --filter @sse/web test
```
Expected: build succeeds; all web tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/pages/ExpenseList.vue
git commit -m "feat(web): add employee expense list filters and sorting"
```

---

## Self-Review

**Spec coverage (Stage B4 / P2-14 employee list):**
- Date range, status, category, amount range, keyword → Tasks 2–3, 6.
- Sorting by time/amount with direction → Tasks 1–3, 6.
- Pagination preserved (existing) → Task 6 keeps `page`/`pageSize`.
- Backend scoping to the employee is preserved → `buildEmployeeExpenseFilter` always starts with `er.user_id = $1`.
- No new migration / endpoint → only query params and UI.

**Placeholder scan:** No `TBD`/`TODO`; every code step is complete.

**Type consistency:** `ExpenseQuery.sortBy`/`sortOrder` are declared in Task 1 and used by the SQL helper, route, and Web utility. `ExpenseListFilters` field names match the template `v-model`s.

**Known boundaries:**
- Sorting by `expenseDate` is intentionally out of scope; it requires aggregating item dates per report. The design's “日期” column sorts by report `createdAt`.
- The employee branch ignores `applicantId`/`applicantName` by design (an employee only sees their own reports).
- Clearing filters resets sort to newest-first.
