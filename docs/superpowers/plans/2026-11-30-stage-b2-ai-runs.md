# Stage B2: AI Intelligence Data Layer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the `ai_runs` / `ai_feedback` / `expense_category_aliases` schema, repositories, category-hierarchy support, feedback endpoint, and 30-day retention, so Stage B1 capture can persist runs and resolve dynamic categories.

**Architecture:** One additive migration (`030_ai_intelligence.sql`) plus two focused repositories in `@sse/db`. Shared types live in `@sse/shared`. The API exposes a small feedback endpoint and starts a retention timer on boot. No existing table/column is modified destructively.

**Tech Stack:** TypeScript, PostgreSQL (pgcrypto), Express 4, Jest + ts-jest, existing `pool` / `Queryable`.

**Execution order:** This plan must be merged **before** `2026-11-30-stage-b1-capture.md`. B1 consumes `PgAiRunRepo`, `PgCategoryAliasRepo`, and the new category `parent_id` column.

---

## File Structure

- Create: `packages/db/src/migrations/030_ai_intelligence.sql`
- Create: `packages/shared/src/types/ai-intelligence.ts`
- Modify: `packages/shared/src/types/index.ts`
- Create: `packages/db/src/repositories/pg-ai-run-repo.ts`
- Create: `packages/db/src/repositories/pg-category-alias-repo.ts`
- Modify: `packages/db/src/repositories/index.ts`
- Create: `packages/api/src/services/ai-run-retention.ts`
- Modify: `packages/api/src/index.ts`
- Modify: `packages/api/src/routes/ai.ts`
- Modify: `.env.example`
- Test: `packages/db/src/__tests__/pg-ai-run-repo.test.ts`
- Test: `packages/db/src/__tests__/pg-category-alias-repo.test.ts`
- Test: `packages/api/src/__tests__/ai-run-retention.test.ts`
- Test: `packages/api/src/__tests__/ai-feedback-route.test.ts`

---

### Task 1: Migration `030_ai_intelligence.sql`

**Files:**
- Create: `packages/db/src/migrations/030_ai_intelligence.sql`

- [ ] **Step 1: Write the migration**

Create `packages/db/src/migrations/030_ai_intelligence.sql`:

```sql
-- 030_ai_intelligence.sql
-- Stage B2: AI run audit, feedback, dynamic category aliases, category hierarchy.
-- Additive only. Safe to re-run (IF NOT EXISTS / ON CONFLICT).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- The admin category API already reads/writes parent_id; add it if a database
-- was created before the column existed.
ALTER TABLE expense_categories
  ADD COLUMN IF NOT EXISTS parent_id UUID REFERENCES expense_categories(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_expense_categories_parent
  ON expense_categories(parent_id);

CREATE TABLE IF NOT EXISTS ai_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_id UUID REFERENCES expense_reports(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN (
    'capture_text', 'capture_image', 'capture_invoice',
    'assistant', 'verify'
  )),
  status TEXT NOT NULL CHECK (status IN ('success', 'partial', 'failed')),
  engine TEXT,
  model TEXT,
  latency_ms INTEGER,
  input_hash TEXT,
  error_code TEXT,
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_runs_user_created
  ON ai_runs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_runs_kind_created
  ON ai_runs(kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_runs_created
  ON ai_runs(created_at DESC);

CREATE TABLE IF NOT EXISTS ai_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES ai_runs(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_index INTEGER NOT NULL CHECK (item_index >= 0),
  field TEXT NOT NULL CHECK (field IN ('category', 'amount', 'date', 'description')),
  suggested TEXT,
  accepted TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_feedback_run
  ON ai_feedback(run_id);
CREATE INDEX IF NOT EXISTS idx_ai_feedback_user_created
  ON ai_feedback(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS expense_category_aliases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES expense_categories(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'seed' CHECK (source IN ('seed', 'learned', 'admin')),
  weight NUMERIC(4,2) NOT NULL DEFAULT 1.0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (category_id, alias)
);

CREATE INDEX IF NOT EXISTS idx_category_aliases_alias
  ON expense_category_aliases (lower(alias));

INSERT INTO expense_category_aliases (category_id, alias, source)
SELECT c.id, v.alias, 'seed'
FROM (VALUES
  ('交通', '打车'),
  ('交通', '地铁'),
  ('交通', '公交'),
  ('交通', '高铁'),
  ('交通', '火车'),
  ('交通', '机票'),
  ('交通', '出租车'),
  ('交通', '滴滴'),
  ('住宿', '酒店'),
  ('住宿', '宾馆'),
  ('住宿', '民宿'),
  ('住宿', '住宿'),
  ('住宿', '房费'),
  ('餐饮', '吃饭'),
  ('餐饮', '聚餐'),
  ('餐饮', '午餐'),
  ('餐饮', '晚餐'),
  ('餐饮', '外卖'),
  ('餐饮', '咖啡'),
  ('招待', '客户'),
  ('招待', '招待'),
  ('招待', '宴请'),
  ('招待', '礼品'),
  ('办公用品', '文具'),
  ('办公用品', '打印'),
  ('办公用品', '耗材'),
  ('办公用品', '办公'),
  ('通讯', '话费'),
  ('通讯', '流量'),
  ('通讯', '宽带'),
  ('通讯', '电话'),
  ('培训', '课程'),
  ('培训', '培训'),
  ('培训', '考试'),
  ('培训', '证书'),
  ('其他', '杂费'),
  ('其他', '其他')
) AS v(category_name, alias)
JOIN expense_categories c ON c.name = v.category_name
ON CONFLICT (category_id, alias) DO NOTHING;
```

- [ ] **Step 2: Run the migration against a disposable database**

On Windows PowerShell, build first (the migrate script reads `dist/migrations`), then set the port and migrate:
```powershell
pnpm --filter @sse/db build
$env:DB_PORT='5433'; pnpm --filter @sse/db migrate
```
Expected: `Applied 030` (or "Database is up to date" if already applied). Then verify:
```powershell
docker compose exec -T postgres psql -U sse -d sse -c "\d ai_runs"
docker compose exec -T postgres psql -U sse -d sse -c "SELECT count(*) FROM expense_category_aliases;"
```
Expected: `ai_runs` exists; alias count ≥ 37.

- [ ] **Step 3: Commit**

```bash
git add packages/db/src/migrations/030_ai_intelligence.sql
git commit -m "feat(db): add AI runs, feedback, and category alias schema"
```

---

### Task 2: Shared types

**Files:**
- Create: `packages/shared/src/types/ai-intelligence.ts`
- Modify: `packages/shared/src/types/index.ts`

- [ ] **Step 1: Create the types**

Create `packages/shared/src/types/ai-intelligence.ts`:

```typescript
export type AiRunKind =
  | 'capture_text'
  | 'capture_image'
  | 'capture_invoice'
  | 'assistant'
  | 'verify';

export type AiRunStatus = 'success' | 'partial' | 'failed';

export interface AiRun {
  id: string;
  userId: string;
  reportId?: string;
  kind: AiRunKind;
  status: AiRunStatus;
  engine?: string;
  model?: string;
  latencyMs?: number;
  inputHash?: string;
  errorCode?: string;
  result?: unknown;
  createdAt: Date | string;
}

export interface RecordAiRunInput {
  userId: string;
  reportId?: string | null;
  kind: AiRunKind;
  status: AiRunStatus;
  engine?: string | null;
  model?: string | null;
  latencyMs?: number | null;
  inputHash?: string | null;
  errorCode?: string | null;
  result?: unknown;
}

export type AiFeedbackField = 'category' | 'amount' | 'date' | 'description';

export interface AiFeedback {
  id: string;
  runId: string;
  userId: string;
  itemIndex: number;
  field: AiFeedbackField;
  suggested?: string;
  accepted?: string;
  createdAt: Date | string;
}

export interface RecordAiFeedbackInput {
  runId: string;
  userId: string;
  itemIndex: number;
  field: AiFeedbackField;
  suggested?: string | null;
  accepted?: string | null;
}

export type CategoryAliasSource = 'seed' | 'learned' | 'admin';

export interface ExpenseCategoryAlias {
  id: string;
  categoryId: string;
  alias: string;
  source: CategoryAliasSource;
  weight: number;
  createdAt: Date | string;
}
```

- [ ] **Step 2: Export the types**

In `packages/shared/src/types/index.ts`, append:

```typescript
export type {
  AiRunKind,
  AiRunStatus,
  AiRun,
  RecordAiRunInput,
  AiFeedbackField,
  AiFeedback,
  RecordAiFeedbackInput,
  CategoryAliasSource,
  ExpenseCategoryAlias,
} from './ai-intelligence';
```

- [ ] **Step 3: Build the shared package**

Run:
```bash
pnpm --filter @sse/shared build
```
Expected: `tsc` succeeds.

- [ ] **Step 4: Commit**

```bash
git add packages/shared/src/types/ai-intelligence.ts packages/shared/src/types/index.ts
git commit -m "feat(shared): add AI run and category alias types"
```

---

### Task 3: `PgAiRunRepo`

**Files:**
- Create: `packages/db/src/repositories/pg-ai-run-repo.ts`
- Test: `packages/db/src/__tests__/pg-ai-run-repo.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/db/src/__tests__/pg-ai-run-repo.test.ts`:

```typescript
import { PgAiRunRepo } from '../repositories/pg-ai-run-repo';
import type { Queryable } from '../transaction';

function fakeDb(result: any): { db: Queryable; query: jest.Mock } {
  const query = jest.fn().mockResolvedValue(result);
  return { db: { query } as unknown as Queryable, query };
}

describe('PgAiRunRepo', () => {
  it('records a run and maps the returned row', async () => {
    const row = {
      id: 'run-1',
      user_id: 'user-1',
      report_id: null,
      kind: 'capture_text',
      status: 'success',
      engine: 'fill',
      model: 'qwen2.5:7b',
      latency_ms: 820,
      input_hash: 'abc',
      error_code: null,
      result: { itemCount: 2 },
      created_at: new Date('2026-11-30T10:00:00Z'),
    };
    const { db, query } = fakeDb({ rows: [row] });
    const repo = new PgAiRunRepo();

    const run = await repo.record(
      {
        userId: 'user-1',
        kind: 'capture_text',
        status: 'success',
        engine: 'fill',
        model: 'qwen2.5:7b',
        latencyMs: 820,
        inputHash: 'abc',
        result: { itemCount: 2 },
      },
      db,
    );

    expect(query).toHaveBeenCalledTimes(1);
    expect(String(query.mock.calls[0][0])).toContain('INSERT INTO ai_runs');
    expect(run).toMatchObject({
      id: 'run-1',
      userId: 'user-1',
      kind: 'capture_text',
      status: 'success',
      latencyMs: 820,
      inputHash: 'abc',
      result: { itemCount: 2 },
    });
  });

  it('finds a run by id', async () => {
    const { db, query } = fakeDb({ rows: [] });
    const repo = new PgAiRunRepo();
    await expect(repo.findById('missing', db)).resolves.toBeNull();
    expect(String(query.mock.calls[0][0])).toContain('WHERE id = $1');
  });

  it('deletes runs older than the retention window and returns the count', async () => {
    const { db, query } = fakeDb({ rows: [], rowCount: 4 });
    const repo = new PgAiRunRepo();
    await expect(repo.pruneOlderThan(30, db)).resolves.toBe(4);
    expect(String(query.mock.calls[0][0])).toContain("interval '1 day'");
    expect(query.mock.calls[0][1]).toEqual([30]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/db test -- pg-ai-run-repo.test.ts
```
Expected: FAIL with `Cannot find module '../repositories/pg-ai-run-repo'`.

- [ ] **Step 3: Write the repository**

Create `packages/db/src/repositories/pg-ai-run-repo.ts`:

```typescript
import type {
  AiFeedback,
  AiRun,
  RecordAiFeedbackInput,
  RecordAiRunInput,
} from '@sse/shared';
import { pool } from '../connection';
import type { Queryable } from '../transaction';

const RUN_COLUMNS = `id, user_id, report_id, kind, status, engine, model,
  latency_ms, input_hash, error_code, result, created_at`;
const FEEDBACK_COLUMNS = `id, run_id, user_id, item_index, field, suggested,
  accepted, created_at`;

function mapRun(row: any): AiRun {
  return {
    id: row.id,
    userId: row.user_id,
    reportId: row.report_id ?? undefined,
    kind: row.kind,
    status: row.status,
    engine: row.engine ?? undefined,
    model: row.model ?? undefined,
    latencyMs: row.latency_ms ?? undefined,
    inputHash: row.input_hash ?? undefined,
    errorCode: row.error_code ?? undefined,
    result: row.result ?? undefined,
    createdAt: row.created_at,
  };
}

function mapFeedback(row: any): AiFeedback {
  return {
    id: row.id,
    runId: row.run_id,
    userId: row.user_id,
    itemIndex: row.item_index,
    field: row.field,
    suggested: row.suggested ?? undefined,
    accepted: row.accepted ?? undefined,
    createdAt: row.created_at,
  };
}

export class PgAiRunRepo {
  async record(input: RecordAiRunInput, db: Queryable = pool): Promise<AiRun> {
    const { rows } = await db.query(
      `INSERT INTO ai_runs (
         user_id, report_id, kind, status, engine, model, latency_ms,
         input_hash, error_code, result
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING ${RUN_COLUMNS}`,
      [
        input.userId,
        input.reportId ?? null,
        input.kind,
        input.status,
        input.engine ?? null,
        input.model ?? null,
        input.latencyMs ?? null,
        input.inputHash ?? null,
        input.errorCode ?? null,
        input.result === undefined ? null : JSON.stringify(input.result),
      ],
    );
    return mapRun(rows[0]);
  }

  async findById(id: string, db: Queryable = pool): Promise<AiRun | null> {
    const { rows } = await db.query(
      `SELECT ${RUN_COLUMNS} FROM ai_runs WHERE id = $1`,
      [id],
    );
    return rows.length === 0 ? null : mapRun(rows[0]);
  }

  async recordFeedback(
    input: RecordAiFeedbackInput,
    db: Queryable = pool,
  ): Promise<AiFeedback> {
    const { rows } = await db.query(
      `INSERT INTO ai_feedback (
         run_id, user_id, item_index, field, suggested, accepted
       ) VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${FEEDBACK_COLUMNS}`,
      [
        input.runId,
        input.userId,
        input.itemIndex,
        input.field,
        input.suggested ?? null,
        input.accepted ?? null,
      ],
    );
    return mapFeedback(rows[0]);
  }

  async pruneOlderThan(days: number, db: Queryable = pool): Promise<number> {
    const result: { rows: any[]; rowCount?: number | null } = await db.query(
      `DELETE FROM ai_runs WHERE created_at < now() - ($1::int * interval '1 day')`,
      [days],
    );
    return result.rowCount ?? 0;
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/db test -- pg-ai-run-repo.test.ts
```
Expected: PASS — 3 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/db/src/repositories/pg-ai-run-repo.ts packages/db/src/__tests__/pg-ai-run-repo.test.ts
git commit -m "feat(db): add AI run repository"
```

---

### Task 4: `PgCategoryAliasRepo`

**Files:**
- Create: `packages/db/src/repositories/pg-category-alias-repo.ts`
- Test: `packages/db/src/__tests__/pg-category-alias-repo.test.ts`
- Modify: `packages/db/src/repositories/index.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/db/src/__tests__/pg-category-alias-repo.test.ts`:

```typescript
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/db test -- pg-category-alias-repo.test.ts
```
Expected: FAIL with missing module.

- [ ] **Step 3: Write the repository**

Create `packages/db/src/repositories/pg-category-alias-repo.ts`:

```typescript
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
      `SELECT id FROM expense_categories WHERE lower(name) = lower($1) LIMIT 1`,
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
```

- [ ] **Step 4: Export the repositories**

In `packages/db/src/repositories/index.ts`, add:

```typescript
export { PgAiRunRepo } from './pg-ai-run-repo';
export { PgCategoryAliasRepo } from './pg-category-alias-repo';
```

- [ ] **Step 5: Run the test and build**

Run:
```bash
pnpm --filter @sse/db test -- pg-category-alias-repo.test.ts
pnpm --filter @sse/db build
```
Expected: PASS — 3 tests; build succeeds.

- [ ] **Step 6: Commit**

```bash
git add packages/db/src/repositories/pg-category-alias-repo.ts packages/db/src/repositories/index.ts packages/db/src/__tests__/pg-category-alias-repo.test.ts
git commit -m "feat(db): add category alias repository"
```

---

### Task 5: Feedback endpoint

**Files:**
- Modify: `packages/api/src/routes/ai.ts`
- Test: `packages/api/src/__tests__/ai-feedback-route.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/api/src/__tests__/ai-feedback-route.test.ts`:

```typescript
jest.mock('../services/ai-engines', () => {
  const actual = jest.requireActual('../services/ai-engines');
  return {
    ...actual,
    loadAiConfig: jest.fn(),
    createFillProvider: jest.fn(),
    createOCREngine: jest.fn(),
    getSmartFillEngine: jest.fn(),
    getSmartFillVisionEngine: jest.fn(),
  };
});

jest.mock('@sse/db', () => {
  const actual = jest.requireActual('@sse/db');
  return {
    ...actual,
    PgAiRunRepo: jest.fn(),
    PgCategoryAliasRepo: jest.fn(),
  };
});

import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { signToken } from '@sse/auth';
import { aiRoutes } from '../routes/ai';
import { errorHandler } from '../middleware/error';
import { PgAiRunRepo, PgCategoryAliasRepo } from '@sse/db';

const mockRunRepo = { findById: jest.fn(), recordFeedback: jest.fn() };
const mockAliasRepo = { learnAlias: jest.fn() };

const token = signToken({ userId: 'user-1', role: 'employee', department: 'ops' });
const otherToken = signToken({ userId: 'user-2', role: 'employee', department: 'ops' });

let url: string;
let server: Server;

function listen(app: express.Express): Promise<{ url: string; server: Server }> {
  return new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => {
      const { port } = instance.address() as AddressInfo;
      resolve({ url: `http://127.0.0.1:${port}`, server: instance });
    });
  });
}

function feedback(authToken: string, body: unknown) {
  return fetch(`${url}/ai/runs/run-1/feedback`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${authToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

beforeAll(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const app = express();
  app.use(express.json());
  app.use('/ai', aiRoutes);
  app.use(errorHandler);
  ({ url, server } = await listen(app));
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  (console.error as jest.Mock).mockRestore();
});

beforeEach(() => {
  jest.clearAllMocks();
  (PgAiRunRepo as unknown as jest.Mock).mockImplementation(() => mockRunRepo);
  (PgCategoryAliasRepo as unknown as jest.Mock).mockImplementation(() => mockAliasRepo);
  mockRunRepo.findById.mockReset();
  mockRunRepo.recordFeedback.mockReset();
  mockAliasRepo.learnAlias.mockReset();
  mockRunRepo.recordFeedback.mockResolvedValue({ id: 'fb-1' });
});

describe('POST /ai/runs/:id/feedback', () => {
  it('records feedback and learns a category alias', async () => {
    mockRunRepo.findById.mockResolvedValue({ id: 'run-1', userId: 'user-1' });

    const response = await feedback(token, {
      itemIndex: 0,
      field: 'category',
      suggested: '办公用品',
      accepted: '招待',
    });

    expect(response.status).toBe(201);
    expect(mockRunRepo.recordFeedback).toHaveBeenCalledWith(
      expect.objectContaining({ runId: 'run-1', userId: 'user-1', field: 'category' }),
    );
    expect(mockAliasRepo.learnAlias).toHaveBeenCalledWith('招待', '办公用品');
  });

  it('rejects feedback for another user\'s run', async () => {
    mockRunRepo.findById.mockResolvedValue({ id: 'run-1', userId: 'user-1' });

    const response = await feedback(otherToken, {
      itemIndex: 0,
      field: 'amount',
      suggested: '10',
      accepted: '12',
    });

    expect(response.status).toBe(403);
  });

  it('rejects an unknown feedback field', async () => {
    const response = await feedback(token, { itemIndex: 0, field: 'nope' });
    expect(response.status).toBe(400);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/api test -- ai-feedback-route.test.ts
```
Expected: FAIL — route returns 404.

- [ ] **Step 3: Implement the route**

In `packages/api/src/routes/ai.ts`, add the import near the top:

```typescript
import { PgAiRunRepo, PgCategoryAliasRepo } from '@sse/db';
```

Add the route immediately after the `GET /status` handler:

```typescript
const FEEDBACK_FIELDS = ['category', 'amount', 'date', 'description'] as const;

router.post(
  '/runs/:id/feedback',
  asyncWrap(async (req, res) => {
    const { itemIndex, field, suggested, accepted } = req.body ?? {};
    if (
      !Number.isInteger(itemIndex) ||
      itemIndex < 0 ||
      !FEEDBACK_FIELDS.includes(field)
    ) {
      throw new AppError(400, 'INVALID_PARAMS', '反馈字段不合法');
    }

    const runRepo = new PgAiRunRepo();
    const run = await runRepo.findById(req.params.id);
    if (!run) throw new AppError(404, 'NOT_FOUND', '识别记录不存在');
    if (run.userId !== req.user!.userId) {
      throw new AppError(403, 'FORBIDDEN', '无权反馈此识别记录');
    }

    const feedback = await runRepo.recordFeedback({
      runId: run.id,
      userId: req.user!.userId,
      itemIndex,
      field,
      suggested: typeof suggested === 'string' ? suggested : null,
      accepted: typeof accepted === 'string' ? accepted : null,
    });

    if (field === 'category' && typeof suggested === 'string' && typeof accepted === 'string') {
      await new PgCategoryAliasRepo().learnAlias(accepted, suggested);
    }

    res.status(201).json(feedback);
  }),
);
```

- [ ] **Step 4: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/api test -- ai-feedback-route.test.ts
```
Expected: PASS — 3 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/routes/ai.ts packages/api/src/__tests__/ai-feedback-route.test.ts
git commit -m "feat(api): add AI capture feedback endpoint"
```

---

### Task 6: Retention service

**Files:**
- Create: `packages/api/src/services/ai-run-retention.ts`
- Test: `packages/api/src/__tests__/ai-run-retention.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/api/src/__tests__/ai-run-retention.test.ts`:

```typescript
import { createAiRunRetention } from '../services/ai-run-retention';

describe('createAiRunRetention', () => {
  it('prunes runs older than 30 days by default', async () => {
    const pruneOlderThan = jest.fn().mockResolvedValue(7);
    const retention = createAiRunRetention({ pruneOlderThan });

    await expect(retention.runOnce()).resolves.toBe(7);
    expect(pruneOlderThan).toHaveBeenCalledWith(30);
  });

  it('honours explicit days and swallows prune errors', async () => {
    const pruneOlderThan = jest.fn().mockRejectedValue(new Error('db down'));
    const retention = createAiRunRetention({ pruneOlderThan, days: 7 });

    await expect(retention.runOnce()).resolves.toBe(0);
    expect(pruneOlderThan).toHaveBeenCalledWith(7);
  });

  it('starts and stops a single timer', () => {
    jest.useFakeTimers();
    const pruneOlderThan = jest.fn().mockResolvedValue(0);
    const retention = createAiRunRetention({
      pruneOlderThan,
      intervalMs: 1000,
    });

    retention.start();
    retention.start();
    jest.advanceTimersByTime(1000);
    expect(pruneOlderThan).toHaveBeenCalledTimes(2);

    retention.stop();
    jest.advanceTimersByTime(5000);
    expect(pruneOlderThan).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/api test -- ai-run-retention.test.ts
```
Expected: FAIL with missing module.

- [ ] **Step 3: Write the service**

Create `packages/api/src/services/ai-run-retention.ts`:

```typescript
export interface AiRunRetentionDeps {
  pruneOlderThan: (days: number) => Promise<number>;
  days?: number;
  intervalMs?: number;
  logger?: { info(obj: unknown, msg?: string): void; error(obj: unknown, msg?: string): void };
}

export interface AiRunRetention {
  days: number;
  intervalMs: number;
  runOnce(): Promise<number>;
  start(): void;
  stop(): void;
}

function envInt(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function createAiRunRetention(deps: AiRunRetentionDeps): AiRunRetention {
  const days = deps.days ?? envInt('AI_RUN_RETENTION_DAYS', 30);
  const intervalMs = deps.intervalMs ?? envInt('AI_RUN_RETENTION_INTERVAL_MS', 6 * 60 * 60 * 1000);
  let timer: NodeJS.Timeout | null = null;

  async function runOnce(): Promise<number> {
    try {
      const deleted = await deps.pruneOlderThan(days);
      deps.logger?.info({ deleted, days }, 'ai_runs_pruned');
      return deleted;
    } catch (error) {
      deps.logger?.error({ err: error }, 'ai_runs_prune_failed');
      return 0;
    }
  }

  function start(): void {
    if (timer) return;
    timer = setInterval(() => {
      void runOnce();
    }, intervalMs);
    timer.unref?.();
    void runOnce();
  }

  function stop(): void {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  }

  return { days, intervalMs, runOnce, start, stop };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/api test -- ai-run-retention.test.ts
```
Expected: PASS — 3 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/services/ai-run-retention.ts packages/api/src/__tests__/ai-run-retention.test.ts
git commit -m "feat(api): add AI run retention service"
```

---

### Task 7: Wire retention into the API lifecycle

**Files:**
- Modify: `packages/api/src/index.ts`

- [ ] **Step 1: Add imports**

In `packages/api/src/index.ts`:

Change:
```typescript
import { PgApproverAssignmentRepo } from '@sse/db';
```
to:
```typescript
import { PgAiRunRepo, PgApproverAssignmentRepo } from '@sse/db';
```

Add after the existing service imports:
```typescript
import { createAiRunRetention } from './services/ai-run-retention';
```

- [ ] **Step 2: Add the instance variable**

Next to `let anomalyTimer: NodeJS.Timeout | null = null;`, add:

```typescript
let aiRunRetention: ReturnType<typeof createAiRunRetention> | null = null;
```

- [ ] **Step 3: Start retention after the server boots**

In the `app.listen` callback, immediately after `startScheduler();`, add:

```typescript
  const aiRunRepo = new PgAiRunRepo();
  aiRunRetention = createAiRunRetention({
    pruneOlderThan: (days) => aiRunRepo.pruneOlderThan(days),
    logger,
  });
  aiRunRetention.start();
```

- [ ] **Step 4: Stop retention on shutdown**

In `async function shutdown(server: Server)`, after the `anomalyTimer` block, add:

```typescript
  if (aiRunRetention) {
    aiRunRetention.stop();
    aiRunRetention = null;
  }
```

- [ ] **Step 5: Build and run the full API suite**

Run:
```bash
pnpm --filter @sse/api build
pnpm --filter @sse/api test
```
Expected: build succeeds; all tests pass (≥ 294).

- [ ] **Step 6: Commit**

```bash
git add packages/api/src/index.ts
git commit -m "feat(api): start AI run retention on boot"
```

---

### Task 8: Document environment variables

**Files:**
- Modify: `.env.example`

- [ ] **Step 1: Append the settings**

Append to `.env.example`:

```dotenv

# --- AI run retention (Stage B2) ---
# ai_runs rows older than this many days are deleted. 0/empty = 30.
AI_RUN_RETENTION_DAYS=30
# How often the cleanup runs. Default 6 hours.
AI_RUN_RETENTION_INTERVAL_MS=21600000
```

- [ ] **Step 2: Commit**

```bash
git add .env.example
git commit -m "docs(env): document AI run retention settings"
```

---

## Self-Review

**Spec coverage (Stage B2):**
- `030_ai_intelligence.sql` with `ai_runs`, `ai_feedback`, `expense_category_aliases` → Task 1.
- Category `parent_id` (needed by the existing admin category API and B1 resolver) → Task 1.
- Repositories for runs/feedback and alias learning → Tasks 3–4.
- Feedback capture endpoint → Task 5.
- 30-day retention job → Tasks 6–7.
- No raw text stored: `ai_runs.result` is JSONB of structured fields; `input_hash` only → schema + repo contract.

**Placeholder scan:** No `TBD`/`TODO`; every code step is complete.

**Type consistency:** `RecordAiRunInput` / `AiRun` / `RecordAiFeedbackInput` are defined in Task 2 and used unchanged in Task 3/5. `PgAiRunRepo`, `PgCategoryAliasRepo` names match exports and route imports.

**Known boundaries:**
- `expense_category_aliases.weight` is used as a confidence prior but no resolver weighting logic ships in B2; B1 uses exact matching.
- `ai_runs.result` intentionally excludes OCR raw text; do not add `rawText` to it in B1.
- Existing `GET /categories` is unchanged; B1 adds richer category data via a service loader.
