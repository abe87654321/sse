# Stage C2: Approval Inbox Risk + Batch Actions Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development or executing-plans. Checkbox (`- [ ]`) syntax.
> **Execution:** TDD → spec review → code quality review → GATE 2 (commit) → update `docs/2026-12-01-sse-process.md`.

**Goal:** Make the approver “审一单” fast: enrich the pending list with waiting time + a green/yellow/red risk badge + reasons, add server-side filter/sort, and add `POST /approvals/batch` with per-item results so partial failures are visible. Gate batch behind `APPROVAL_BATCH`.

**Source design:** `docs/2026-11-29-sse-intelligent-experience-design.md` §6.4; `2026-11-12-sse-multi-role-analysis.md` P2-14 / P2-15; roadmap C2 (`2026-11-30-sse-unified-roadmap.md`).

**Depends on C1:** `deriveApprovalRisk` (`blocked|warning|pass|unverified`) and the `verificationSummary.risk` contract already exist and are reused.

**Architecture:**
- **Core (pure):** new `deriveApprovalListRisk(...)` maps C1 verification risk + business rules → `green|yellow|red` with reasons. No DB.
- **API pending:** keep the existing **array** response (non-breaking). Enrich each row with `waitingHours`, `risk`, `riskReasons`, `verificationStatus`; apply `department/risk/amountMin/amountMax/waitingMoreThan/sort` in JS after enrichment (pending sets are small; no pagination).
- **API batch:** extract the single approve/reject handlers into reusable functions; `POST /approvals/batch` loops ids, each in its own try/catch, and returns `{ results }`. Red items are skipped on approve.
- **No migration.** Uses `expense_reports.submitted_at/updated_at`, `approval_records.step_started_at/result/approved_at`, `invoices.verification_status/verification_result`.
- **Flags:** `APPROVAL_BATCH` (server, default off → 503), `VITE_APPROVAL_BATCH` (web build, default off → hide batch UI). Threshold `APPROVAL_RED_AMOUNT_THRESHOLD` (default `5000`).

**Tech Stack:** TypeScript, Express 4, PostgreSQL, Jest + ts-jest, Vue 3 + Vitest.

**Exit criteria:** list shows waiting time + risk badge; red items cannot be one-click approved; batch 10 with 2 blocked shows `8 成功，2 失败` and reasons; oldest-first sorting enables the ≤24h median target.

---

## File Structure

**Create**
- `packages/core/src/services/approval-list-risk.ts` (or extend `approval-risk.ts`)
- `packages/core/src/services/__tests__/approval-list-risk.test.ts`
- `packages/api/src/services/approval-inbox.ts`
- `packages/api/src/__tests__/approvals-pending-enrich.test.ts`
- `packages/api/src/__tests__/approvals-batch.test.ts`
- `packages/web/src/components/ApprovalRiskBadge.vue`
- `packages/web/src/components/__tests__/ApprovalRiskBadge.test.ts`
- `packages/web/src/pages/__tests__/ApprovalsBatch.test.ts`

**Modify**
- `packages/shared/src/types/approval-record.ts` (or new `approval-inbox.ts`) + `types/index.ts`
- `packages/core/src/services/index.ts`
- `packages/api/src/routes/approvals.ts`
- `packages/web/src/pages/Approvals.vue`
- `docs/2026-12-01-sse-process.md`

**Must stay green**
- `packages/api/src/__tests__/approvals-risk.test.ts`, `approvals-pending.test.ts`
- `packages/web/src/pages/__tests__/Approvals.test.ts`

---

## Design decisions (locked)

1. **List risk (green/yellow/red) is separate from C1 verification risk.**
   - `red`: verification `blocked`; **or** amount > `APPROVAL_RED_AMOUNT_THRESHOLD`; **or** applicant ≥ 2 rejections in the last 30 days.
   - `yellow`: not red, and verification `warning`/`unverified`; **or** waiting > 48h; **or** applicant's first submitted report.
   - `green`: everything else.
   - Precedence: red > yellow > green. Reasons carry `{ code, label, severity }`.
2. **“New employee first order” simplified** to “applicant has ≤ 1 submitted report” (no users.created_at join) — deterministic and testable.
3. **Filters/sort are server-side but applied in JS** after enrichment; response stays `PendingApproval[]` (no breaking shape change). Supported: `department`, `risk`, `amountMin`, `amountMax`, `waitingMoreThan`, `sort=oldest|amount|risk` (risk order red→yellow→green).
4. **Single approve/reject behaviour is unchanged** (verified by C1). Red-skip and batch semantics live in the batch endpoint.
5. **Batch contract:**
   - Request: `{ action: 'approve'|'reject', ids: string[], comment?, acknowledgeVerification? }`.
   - `ids`: 1..50, de-duplicated; `reject` requires non-empty `comment`.
   - Each id independent; never rolls back others.
   - Approve: recompute list risk; `red` → `{ ok:false, code:'RISK_RED_SKIPPED' }`; otherwise call the shared approve (C1 gate still applies: `blocked`→fail, `warning` without ack→fail).
   - Reject: call the shared reject.
   - Response: `{ results: [{ id, ok, code?, message? }] }`.
6. **Flag:** `APPROVAL_BATCH !== 'true'` → `POST /approvals/batch` returns `503 APPROVAL_BATCH_DISABLED`. List enrichment/filters are always on.

---

### Task 1: Shared projection types

**Files:** modify `packages/shared/src/types/approval-record.ts`, `packages/shared/src/types/index.ts`.

- [ ] **Step 1: Add types**

```typescript
import type { VerificationStatus } from './invoice-verification';
import type { ApprovalRiskReason } from './invoice-verification';

export type ApprovalListRisk = 'green' | 'yellow' | 'red';

export type PendingApproval = {
  id: string;
  reportId: string;
  step: number;
  approverId: string;
  stepStartedAt: string;
  result: string;
  serialNo: string;
  title: string;
  totalAmount: number;
  userId: string;
  applicantName: string;
  department: string;
  waitingHours: number;
  risk: ApprovalListRisk;
  riskReasons: ApprovalRiskReason[];
  verificationStatus: VerificationStatus;
};

export type ApprovalBatchAction = 'approve' | 'reject';
export type ApprovalBatchRequest = {
  action: ApprovalBatchAction;
  ids: string[];
  comment?: string;
  acknowledgeVerification?: boolean;
};
export type ApprovalBatchResult = { id: string; ok: boolean; code?: string; message?: string };
export type ApprovalBatchResponse = { results: ApprovalBatchResult[] };
```

Export `PendingApproval`, `ApprovalListRisk`, `ApprovalBatch*` from `types/index.ts`.

- [ ] **Step 2: Build + commit**

```bash
pnpm --filter @sse/shared build
git commit -am "feat(shared): add pending approval and batch types"
```

---

### Task 2: Core `deriveApprovalListRisk` (pure, TDD)

**Files:** create `packages/core/src/services/approval-list-risk.ts` + test; export from `services/index.ts`.

- [ ] **Step 1: Failing test**

Cover: green baseline; red on `blocked`; red on amount > threshold; red on `recentRejections >= 2`; yellow on `warning`, `unverified`, waiting > 48, first order; precedence red over yellow; reason codes.

```typescript
import { deriveApprovalListRisk } from '../approval-list-risk';

const base = {
  verification: { status: 'pass' as const, checks: [], invoices: [] },
  amount: 600, waitingHours: 2, recentRejections: 0, isFirstOrder: false,
  redAmountThreshold: 5000,
};

it('green baseline', () => expect(deriveApprovalListRisk(base).risk).toBe('green'));
it('red on blocked', () => expect(deriveApprovalListRisk({ ...base,
  verification: { status: 'warning', checks: [], invoices: [{ checks: [
    { key: 'item_amount', label: 'x', ok: false, severity: 'error' }] }] } }).risk).toBe('red'));
it('red on amount', () => expect(deriveApprovalListRisk({ ...base, amount: 6000 }).risk).toBe('red'));
it('red on rejections', () => expect(deriveApprovalListRisk({ ...base, recentRejections: 2 }).risk).toBe('red'));
it('yellow on warning/unverified/waiting/first-order', () => {
  expect(deriveApprovalListRisk({ ...base, verification: { status: 'warning', checks: [], invoices: [] } }).risk).toBe('yellow');
  expect(deriveApprovalListRisk({ ...base, verification: { status: 'unverified', checks: [], invoices: [] } }).risk).toBe('yellow');
  expect(deriveApprovalListRisk({ ...base, waitingHours: 72 }).risk).toBe('yellow');
  expect(deriveApprovalListRisk({ ...base, isFirstOrder: true }).risk).toBe('yellow');
});
```

- [ ] **Step 2: Implement**

```typescript
import { deriveApprovalRisk } from './approval-risk';
// rules per design; reasons: verification_blocked / verification_warning /
// verification_unverified / amount_over_threshold / recent_rejections /
// waiting_long / first_order
export function deriveApprovalListRisk(input): { risk: ApprovalListRisk; reasons: ApprovalRiskReason[] } { ... }
```

- [ ] **Step 3: Green + commit**

```bash
pnpm --filter @sse/core test -- approval-list-risk
pnpm --filter @sse/core build
git commit -am "feat(core): derive approval list risk (green/yellow/red)"
```

---

### Task 3: Enrich `GET /approvals/pending`

**Files:** create `packages/api/src/services/approval-inbox.ts`; modify `packages/api/src/routes/approvals.ts`; test `approvals-pending-enrich.test.ts`.

- [ ] **Step 1: Failing test**

Mock `pool.query` by SQL text. Seed 2 pending rows for users u1/u2 with invoices (one blocked, one pass). Assert response items include `waitingHours >= 0`, `risk` (`red`/`green`), `verificationStatus`, and that `?risk=red` filters, `?sort=oldest` orders by `stepStartedAt` asc.

- [ ] **Step 2: `approval-inbox.ts`**

```typescript
export async function enrichPendingApprovals(rows: any[]): Promise<PendingApproval[]>
```
Steps:
- collect `reportIds`, `userIds`.
- `SELECT ei.report_id, i.verification_status, i.verification_result FROM invoices i JOIN expense_items ei ON ei.id=i.item_id WHERE ei.report_id = ANY($1)` → group by report.
- Build `verification = { status: aggregateVerificationStatus(statuses), checks: [], invoices: [{checks}] }`.
- `SELECT er.user_id, count(*) FILTER (WHERE ar.result='rejected' AND ar.approved_at >= now()-interval '30 days') AS recent_rejections FROM approval_records ar JOIN expense_reports er ON er.id=ar.report_id WHERE er.user_id=ANY($1) GROUP BY er.user_id`.
- `SELECT user_id, count(*) AS submitted_count FROM expense_reports WHERE user_id=ANY($1) AND status IN ('pending','approved','paid','rejected') GROUP BY user_id`.
- `waitingHours = (Date.now()-new Date(step_started_at))/3600000`.
- `deriveApprovalListRisk({ verification, amount, waitingHours, recentRejections, isFirstOrder: submittedCount <= 1, redAmountThreshold })`.

Threshold from `process.env.APPROVAL_RED_AMOUNT_THRESHOLD` (number, default 5000).

- [ ] **Step 3: Route filter/sort**

In `GET /pending`: after the existing role query, call `enrichPendingApprovals(rows)`, then apply filters + sort. Response stays an array.

- [ ] **Step 4: Green + commit**

```bash
pnpm --filter @sse/api test -- approvals-pending-enrich approvals-pending
pnpm --filter @sse/api build
git commit -am "feat(api): enrich pending approvals with waiting time and risk"
```

---

### Task 4: Extract single approve/reject (refactor)

**Files:** modify `packages/api/src/routes/approvals.ts`.

- [ ] **Step 1: Extract reusable functions**

Move the bodies of `POST /:reportId/approve` and `POST /:reportId/reject` into:

```typescript
export async function approveReport(reportId: string, user: { role; userId }, body: { comment?; acknowledgeVerification? }): Promise<{ message; result; nextStep? }>
export async function rejectReport(reportId: string, user: { role; userId }, body: { comment }): Promise<{ message; result }>
```

Routes become thin wrappers. No behaviour change (tests `approvals-risk`, `approvals-pending` stay green).

- [ ] **Step 2: Verify + commit**

```bash
pnpm --filter @sse/api test -- approvals-risk approvals-pending
git commit -am "refactor(api): extract approve/reject approval actions"
```

---

### Task 5: `POST /approvals/batch`

**Files:** modify `packages/api/src/routes/approvals.ts`; test `approvals-batch.test.ts`.

- [ ] **Step 1: Failing test**

- Flag off → `503 APPROVAL_BATCH_DISABLED`.
- `action:'reject'` without comment → `400`.
- 3 ids: one blocked (→ `ok:false VERIFICATION_BLOCKED`), one red by amount (→ `ok:false RISK_RED_SKIPPED`), one clean (→ `ok:true`). Assert `results` length 3 and mixed ok.
- Empty / >50 ids → `400`.

- [ ] **Step 2: Implement**

```typescript
router.post('/batch', asyncWrap(async (req, res) => {
  if (process.env.APPROVAL_BATCH !== 'true') throw new AppError(503, 'APPROVAL_BATCH_DISABLED', '批量审批未启用');
  const { action, ids, comment, acknowledgeVerification } = req.body;
  // validate action, ids (1..50 unique), reject comment
  const results = [];
  for (const id of ids) {
    try {
      if (action === 'reject') { await rejectReport(id, req.user!, { comment }); results.push({ id, ok: true }); }
      else {
        const risk = await computeReportListRisk(id, req.user!); // reuse enrich/query helper
        if (risk === 'red') { results.push({ id, ok: false, code: 'RISK_RED_SKIPPED', message: '红色风险项已跳过' }); continue; }
        await approveReport(id, req.user!, { comment, acknowledgeVerification });
        results.push({ id, ok: true });
      }
    } catch (e: any) {
      results.push({ id, ok: false, code: e?.code || 'INTERNAL_ERROR', message: e?.message || '处理失败' });
    }
  }
  res.json({ results });
}));
```

`computeReportListRisk` reuses the enrichment queries for a single report (amount, verification, rejections, first-order, waiting).

- [ ] **Step 3: Green + commit**

```bash
pnpm --filter @sse/api test -- approvals-batch
pnpm --filter @sse/api build
git commit -am "feat(api): add gated batch approval with per-item results"
```

---

### Task 6: Approvals UI (badge, filters, batch)

**Files:** create `ApprovalRiskBadge.vue` + test, `ApprovalsBatch.test.ts`; modify `Approvals.vue`.

- [ ] **Step 1: `ApprovalRiskBadge.vue`** — props `risk: 'green'|'yellow'|'red'`; labels `正常/注意/风险`; test each.

- [ ] **Step 2: `Approvals.vue`**
  - Filters bar: risk select, department input, amount min/max, “等待 > 48h” checkbox, sort select (oldest/amount/risk). Build query params and refetch.
  - Row shows `ApprovalRiskBadge`, `等待 {{ waitingHours }}h`, and the first `riskReasons[0].label`.
  - Quick approve: `red` → render “查看” instead of “通过”; `yellow` → existing confirm/ack flow.
  - Batch (only when `import.meta.env.VITE_APPROVAL_BATCH === 'true'`): row checkboxes, select-all/invert/clear, batch approve/reject buttons; reject requires comment; on response show `X 成功，Y 失败` and list failed `{code,message}`.
  - Keep existing C1 ack dialog behaviour.

- [ ] **Step 3: Tests**
  - `ApprovalsBatch.test.ts`: renders red badge + hides approve for red; selects items and posts `/approvals/batch`; renders `3 成功，1 失败` with reason.
  - Update `Approvals.test.ts`: existing tests must still pass (the quick-approve button may be hidden for red, so seed green items — current fixture has no `risk`, treat undefined as green).
  - Run `pnpm --filter @sse/web test -- Approvals ApprovalRiskBadge ApprovalsBatch`.

- [ ] **Step 4: Commit**

```bash
git commit -am "feat(web): approval risk badges, filters and batch actions"
```

---

### Task 7: Full verification + docs

- [ ] **Step 1: Build + serial tests** (Windows: set `TEMP/TMP` into workspace first for the web build)

```bash
pnpm -r build
pnpm -r --workspace-concurrency=1 test
```

- [ ] **Step 2: Update `docs/2026-12-01-sse-process.md`**
  - Mark C2 ✅; record flags (`APPROVAL_BATCH`, `VITE_APPROVAL_BATCH`, `APPROVAL_RED_AMOUNT_THRESHOLD`), test counts, and the risk rule definitions.
  - Note pagination for the approval list is **not** included (deferred).

- [ ] **Step 3: Commit docs.**

---

## Verification checklist

- [ ] `deriveApprovalListRisk` unit-tested (green/red×3/yellow×4/precedence/reasons).
- [ ] `GET /approvals/pending` returns `waitingHours`, `risk`, `riskReasons`, `verificationStatus`; filters + sort work; response stays an array.
- [ ] Single approve/reject unchanged (C1 tests green).
- [ ] Batch: flag off → 503; per-item partial success; red skipped; reject requires comment; ≤50 unique ids.
- [ ] UI: risk badge, waiting time, red hides quick approve, batch result summary.
- [ ] `pnpm -r build` + serial `pnpm -r test` green; reviewer no CRITICAL/HIGH.

## Known gaps (deferred)

- Approval list pagination (spec mentions it; C2 plan keeps the existing array to avoid a breaking contract change).
- Batch approve “current page only” is enforced by the client passing only visible ids; API caps at 50.
- `users.created_at`-based “new employee” heuristic is simplified to first submitted report.
