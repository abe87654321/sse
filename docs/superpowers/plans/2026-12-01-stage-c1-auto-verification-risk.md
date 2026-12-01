# Stage C1: Submit-time Verification + Approval Risk Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Execution mode:** TDD → spec review → code quality review → merge → update `docs/2026-12-01-sse-process.md`.

**Goal:** Make “审一单” smooth by (1) extracting a reusable `runReportVerification` service, (2) auto-verifying on upload / save / submit / approve, (3) deriving an approval risk level (`blocked` / `warning` / `pass` / `unverified`), and (4) blocking bad submits/approvals with a concrete diff instead of a generic acknowledgement checkbox.

**Source design:** `docs/2026-11-29-sse-intelligent-experience-design.md` §6.3–6.4; `docs/2026-11-12-sse-multi-role-analysis.md` P2-15 (“核对摘要前置”).

**Architecture:**
- **Core (pure, testable):** new `deriveApprovalRisk(summary)` maps an `InvoiceVerificationSummary` to a risk level + reasons. No DB, no OCR. Existed verifier (`verifyInvoices`) is **not** changed.
- **API service:** new `runReportVerification(reportId, opts)` owns the OCR → `verifyInvoices` → persist (`invoices`, `verification_history`) pipeline currently inlined in `POST /expenses/:id/verify`. Route, submit and approve all call it.
- **API guard:** `AppError` gains an optional `details`; `errorHandler` echoes it, so 409s can carry `checks`.
- **No migration.** `verification_runs.cause` has a CHECK constraint (`migration 024`). We reuse existing causes (`manual`, `system`, `invoice_uploaded`, `items_updated`) and reserve migrations 031/032 for C3/C5.
- **Web:** new `VerificationBadge` / `VerificationDiff`; form disables submit on `blocked` and auto-verifies; approval ack dialog shows concrete checks.

**Tech Stack:** TypeScript, Express 4, PostgreSQL, Jest + ts-jest, Vue 3 + Vitest.

**Ordering:** C1 is independent of C2; C3+ may start after the API contract here freezes.

**Exit criteria (from process doc):**
- 明细 ¥580 / 发票 ¥600：提交被 409 `VERIFICATION_BLOCKED` 阻断，UI 显示差异。
- 缺发票号：允许提交，审批端看到 warning 并可勾选“具体差异”后通过。
- OCR 失败（unverified）：允许提交，审批端**不再**要求通用勾选。
- 重复发票：提交被阻断。
- 通用确认率下降（只有真实 `warning` 要求确认）。

---

## File Structure

**Create**
- `packages/core/src/services/approval-risk.ts`
- `packages/core/src/services/__tests__/approval-risk.test.ts`
- `packages/api/src/services/report-verifier.ts`
- `packages/api/src/__tests__/expenses-submit-verification.test.ts`
- `packages/api/src/__tests__/approvals-risk.test.ts`
- `packages/web/src/components/VerificationBadge.vue`
- `packages/web/src/components/VerificationDiff.vue`
- `packages/web/src/components/__tests__/VerificationBadge.test.ts`
- `packages/web/src/pages/__tests__/ExpenseFormVerification.test.ts`

**Modify**
- `packages/shared/src/types/invoice-verification.ts` (risk types)
- `packages/shared/src/types/index.ts` (re-export)
- `packages/core/src/services/index.ts` (export `deriveApprovalRisk`)
- `packages/api/src/middleware/error.ts` (`details`)
- `packages/api/src/routes/expenses.ts` (use service; submit auto-verify; detail risk)
- `packages/api/src/routes/approvals.ts` (approve re-check; ack narrowing)
- `packages/web/src/pages/ExpenseForm.vue` (badge/diff, auto-verify, blocked submit)
- `packages/web/src/pages/Approvals.vue` (diff in ack dialog; blocked handling)
- `packages/web/src/pages/ApprovalHandle.vue` (diff in ack dialog)

**Test (existing, must stay green)**
- `packages/api/src/__tests__/expenses-verification-capture.test.ts`
- `packages/web/src/pages/__tests__/Approvals.test.ts`
- `packages/core/src/services/__tests__/invoice-verifier.test.ts`

---

## Design decisions (locked)

1. **Risk precedence:** `blocked` > `unverified` > `warning` > `pass`.
2. **Blocked = duplicate OR item_amount error.** Per §6.3 decision note, `report_total` mismatch stays `warning` (might just be a missing invoice). Do **not** widen `verifyInvoices`.
3. **`unverified` does not require approval acknowledgement.** Only `warning` does. `error` (verifier crash) degrades to `unverified` for ack purposes.
4. **Cause mapping without migration:**
   - `/verify` manual → `manual`; `force=true` → `force_ocr`
   - `/verify` body `cause=invoice_uploaded|items_updated` (allowlisted) → same
   - submit → `manual`
   - approve → `system`
5. **`deriveApprovalRisk` input** must scan both `summary.checks` (report-level) and each `summary.invoices[].checks` (per-invoice), so the detail endpoint (which only has stored `verificationResult`) can reuse it.
6. **409 payload shape** (matches design §6.3):
   ```json
   { "error": { "code": "VERIFICATION_BLOCKED", "message": "...",
     "details": { "risk": "blocked", "reasons": [ ... ],
                  "checks": [ { "key","label","severity","expected","actual","message" } ],
                  "verificationSummary": { "...": "InvoiceVerificationSummary" } } } }
   ```

---

### Task 1: Core risk derivation (pure)

**Files:** create `packages/core/src/services/approval-risk.ts`, `.../__tests__/approval-risk.test.ts`; modify `packages/shared/src/types/invoice-verification.ts`, `packages/shared/src/types/index.ts`, `packages/core/src/services/index.ts`.

- [ ] **Step 1: Add shared risk types**

Append to `packages/shared/src/types/invoice-verification.ts`:

```typescript
export type ApprovalRiskLevel = 'blocked' | 'warning' | 'pass' | 'unverified';

export type ApprovalRiskReason = {
  code: string;            // 'duplicate' | 'item_amount' | 'invoice_no' | 'invoice_date' | 'report_total' | 'ocr_unrecognized' | 'verification_error'
  label: string;
  severity: 'error' | 'warning' | 'info';
  checkKey?: string;
};

export type ApprovalRisk = {
  risk: ApprovalRiskLevel;
  reasons: ApprovalRiskReason[];
};
```

Re-export both types from `packages/shared/src/types/index.ts` (next to the existing `VerificationCheck` export).

- [ ] **Step 2: Write the failing test first**

Create `packages/core/src/services/__tests__/approval-risk.test.ts`:

```typescript
import { deriveApprovalRisk } from '../approval-risk';
import type { InvoiceVerificationSummary, VerificationCheck } from '@sse/shared';

const check = (over: Partial<VerificationCheck>): VerificationCheck => ({
  key: 'x', label: 'x', ok: false, severity: 'warning', ...over,
});

function summary(over: Partial<InvoiceVerificationSummary>): InvoiceVerificationSummary {
  return {
    status: 'pass', checkedAt: '2026-12-01T00:00:00.000Z', summary: '',
    counts: { total: 1, pass: 1, warning: 0, unverified: 0, pending: 0 },
    checks: [], invoices: [], ...over,
  };
}

describe('deriveApprovalRisk', () => {
  it('pass when everything is clean', () => {
    expect(deriveApprovalRisk(summary({})).risk).toBe('pass');
  });

  it('pass when there are no invoices', () => {
    expect(deriveApprovalRisk(summary({ status: 'no_invoices' as any })).risk).toBe('pass');
  });

  it('blocks on a duplicate invoice even if severity is warning', () => {
    const s = summary({
      status: 'warning',
      invoices: [{ invoiceId: 'i1', itemId: 'it1', fileName: 'a.pdf', status: 'warning',
        checks: [check({ key: 'duplicate', label: '重复发票', severity: 'warning' })], duplicates: [] }],
    });
    const r = deriveApprovalRisk(s);
    expect(r.risk).toBe('blocked');
    expect(r.reasons[0]).toMatchObject({ code: 'duplicate', severity: 'error' });
  });

  it('blocks on an item_amount error', () => {
    const s = summary({
      status: 'warning',
      invoices: [{ invoiceId: 'i1', itemId: 'it1', fileName: 'a.pdf', status: 'warning',
        checks: [check({ key: 'item_amount', severity: 'error', expected: 580, actual: 600 })], duplicates: [] }],
    });
    expect(deriveApprovalRisk(s).risk).toBe('blocked');
  });

  it('does not block on a report_total mismatch (warning)', () => {
    const s = summary({ status: 'warning', checks: [check({ key: 'report_total', severity: 'warning' })] });
    expect(deriveApprovalRisk(s).risk).toBe('warning');
  });

  it('reports unverified when invoices were not recognised', () => {
    expect(deriveApprovalRisk(summary({ status: 'unverified' })).risk).toBe('unverified');
  });

  it('treats a verifier error as unverified, not blocked', () => {
    expect(deriveApprovalRisk(summary({ status: 'error' as any })).risk).toBe('unverified');
  });

  it('collects a reason for each failing warning check', () => {
    const s = summary({
      status: 'warning',
      invoices: [{ invoiceId: 'i1', itemId: 'it1', fileName: 'a.pdf', status: 'warning',
        checks: [check({ key: 'invoice_no' }), check({ key: 'invoice_date' })], duplicates: [] }],
    });
    const r = deriveApprovalRisk(s);
    expect(r.risk).toBe('warning');
    expect(r.reasons.map((x) => x.code)).toEqual(expect.arrayContaining(['invoice_no', 'invoice_date']));
  });
});
```

- [ ] **Step 3: Run test → red**

```bash
pnpm --filter @sse/shared build
pnpm --filter @sse/core test -- approval-risk
```
Expected: FAIL (module not found).

- [ ] **Step 4: Implement `approval-risk.ts`**

```typescript
import type {
  ApprovalRisk, ApprovalRiskLevel, ApprovalRiskReason,
  InvoiceVerificationSummary, VerificationCheck,
} from '@sse/shared';

type RiskInput = Pick<InvoiceVerificationSummary, 'status'> & {
  checks?: VerificationCheck[];
  invoices?: Array<{ checks?: VerificationCheck[] }>;
};

const BLOCKING_KEYS = new Set(['duplicate']);
const NON_BLOCKING_ERROR_KEYS = new Set(['report_total']);

function failedChecks(input: RiskInput): VerificationCheck[] {
  const all: VerificationCheck[] = [...(input.checks ?? [])];
  for (const inv of input.invoices ?? []) all.push(...(inv.checks ?? []));
  return all.filter((c) => c.ok === false && c.severity !== 'info');
}

export function deriveApprovalRisk(summary: RiskInput): ApprovalRisk {
  const checks = failedChecks(summary);

  const blocking = checks.filter(
    (c) => BLOCKING_KEYS.has(c.key) || (c.severity === 'error' && !NON_BLOCKING_ERROR_KEYS.has(c.key)),
  );
  if (blocking.length > 0) {
    return {
      risk: 'blocked',
      reasons: blocking.map((c) => ({
        code: c.key, label: c.label, severity: 'error', checkKey: c.key,
      })),
    };
  }

  if (summary.status === 'unverified' || summary.status === 'error') {
    return { risk: 'unverified', reasons: [{ code: 'ocr_unrecognized', label: '发票未识别', severity: 'info' }] };
  }

  if (summary.status === 'warning' || checks.length > 0) {
    return {
      risk: 'warning',
      reasons: checks.map((c) => ({ code: c.key, label: c.label, severity: 'warning', checkKey: c.key })),
    };
  }

  const risk: ApprovalRiskLevel = 'pass';
  return { risk, reasons: [] };
}
```

- [ ] **Step 5: Export + run → green**

In `packages/core/src/services/index.ts` add:
```typescript
export { deriveApprovalRisk } from './approval-risk';
```
Run:
```bash
pnpm --filter @sse/shared build
pnpm --filter @sse/core test -- approval-risk
pnpm --filter @sse/core build
```
Expected: all green.

- [ ] **Step 6: Commit**

```bash
git add packages/shared/src/types/invoice-verification.ts packages/shared/src/types/index.ts \
        packages/core/src/services/approval-risk.ts packages/core/src/services/index.ts \
        packages/core/src/services/__tests__/approval-risk.test.ts
git commit -m "feat(core): derive approval risk from invoice verification summary"
```

---

### Task 2: Error middleware carries `details`

**Files:** modify `packages/api/src/middleware/error.ts`; test `packages/api/src/__tests__/error-middleware.test.ts` (create).

- [ ] **Step 1: Failing test**

Create `packages/api/src/__tests__/error-middleware.test.ts`:

```typescript
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { AppError, errorHandler } from '../middleware/error';

it('echoes AppError details in the response', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const app = express();
  app.get('/boom', () => { throw new AppError(409, 'VERIFICATION_BLOCKED', 'x', { checks: [{ key: 'item_amount' }] }); });
  app.use(errorHandler);
  const server: Server = await new Promise((res) => { const s = app.listen(0, '127.0.0.1', () => res(s)); });
  const { port } = server.address() as AddressInfo;
  const r = await fetch(`http://127.0.0.1:${port}/boom`);
  expect(r.status).toBe(409);
  expect(await r.json()).toEqual({ error: { code: 'VERIFICATION_BLOCKED', message: 'x', details: { checks: [{ key: 'item_amount' }] } } });
  await new Promise<void>((res) => server.close(() => res()));
  (console.error as jest.Mock).mockRestore();
});
```

- [ ] **Step 2: Run → red**, then update `error.ts`:

```typescript
export interface HttpError extends Error { status?: number; code?: string; details?: unknown; }

export function errorHandler(err: HttpError, _req, res, _next): void {
  logger.error({ err }, 'api_error');
  const status = err.status || 500;
  const code = err.code || 'INTERNAL_ERROR';
  const message = status === 500 ? '服务器内部错误' : err.message;
  res.status(status).json({ error: { code, message, ...(err.details !== undefined ? { details: err.details } : {}) } });
}

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message); this.name = 'AppError';
  }
}
```

- [ ] **Step 3: Green + commit**

```bash
pnpm --filter @sse/api test -- error-middleware
git add packages/api/src/middleware/error.ts packages/api/src/__tests__/error-middleware.test.ts
git commit -m "feat(api): allow AppError to carry structured details"
```

---

### Task 3: Extract `runReportVerification`

**Files:** create `packages/api/src/services/report-verifier.ts`; modify `packages/api/src/routes/expenses.ts` (`/:id/verify`).

- [ ] **Step 1: Move the pipeline**

Create `packages/api/src/services/report-verifier.ts` with this public shape (body is the existing `/verify` logic, unchanged in behaviour):

```typescript
import type { InvoiceVerificationSummary } from '@sse/shared';
import type { VerificationHistoryCause, VerificationRunActor } from '@sse/core';
import { shouldReOcr, verifyInvoices } from '@sse/core';
import type { VerificationSourceInvoice } from '@sse/core';
import { MINERU_PARSER_VERSION } from '@sse/ai';
import { PgExpenseRepo, PgInvoiceRepo, PgVerificationHistoryRepo, pool, withTransaction } from '@sse/db';
import { createOCREngine } from './ai-engines';
import { MinioStorage } from '../storage/minio-storage';

export type RunReportVerificationOptions = {
  force?: boolean;
  actor: VerificationRunActor;
  cause?: VerificationHistoryCause;
  canSeeDuplicateDetails?: boolean;
};

export async function runReportVerification(
  reportId: string,
  opts: RunReportVerificationOptions
): Promise<InvoiceVerificationSummary> { /* moved body; throws Error('报销单不存在') if missing */ }
```

Key notes for the move:
- Keep `mapInvoiceRow` / `shouldReOcr` / duplicate redaction identical.
- Replace `req.user!.` uses with `opts.actor` and `opts.canSeeDuplicateDetails`.
- Throw a plain `Error('报销单不存在')` if the report is gone; route converts it (see Step 2). Submit/approve already loaded the report.
- Preserve history write: `cause: opts.cause ?? (opts.force ? 'force_ocr' : 'manual')`.

- [ ] **Step 2: Replace the route body**

`POST /expenses/:id/verify` becomes only access checks + service call:

```typescript
router.post('/:id/verify', asyncWrap(async (req, res) => {
  const force = req.body?.force === true;
  const report = await expenseRepo.findById(req.params.id);
  if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');
  await assertReportAccess(report, req.user!);
  if (force && !canWriteReport(req.user!.role as UserRole, req.user!.userId, report.userId)) {
    throw new AppError(403, 'UNAUTHORIZED', '仅单据本人或财务/管理员可强制重新识别');
  }
  const cause = req.body?.cause;
  const allowed = ['manual', 'invoice_uploaded', 'items_updated'];
  const summary = await runReportVerification(report.id, {
    force,
    actor: { type: 'user', id: req.user!.userId, role: req.user!.role },
    cause: allowed.includes(cause) ? cause : (force ? 'force_ocr' : 'manual'),
    canSeeDuplicateDetails: [UserRole.ADMIN, UserRole.FINANCE, UserRole.DEPT_APPROVER].includes(req.user!.role as UserRole),
  });
  const { risk, reasons } = deriveApprovalRisk(summary);
  res.json({ ...summary, risk, riskReasons: reasons });
}));
```

- [ ] **Step 3: Keep existing tests green**

```bash
pnpm --filter @sse/api test -- expenses-verification-capture
```
Expected: PASS (mock call order unchanged; the service uses the same `pool`/repos).

- [ ] **Step 4: Commit**

```bash
git add packages/api/src/services/report-verifier.ts packages/api/src/routes/expenses.ts
git commit -m "refactor(api): extract reusable runReportVerification"
```

---

### Task 4: Submit auto-verification + 409

**Files:** modify `packages/api/src/routes/expenses.ts` (`/:id/submit`); test `packages/api/src/__tests__/expenses-submit-verification.test.ts`.

- [ ] **Step 1: Failing test**

Model it on `expenses-verification-capture.test.ts` (same `@sse/db` mock). Add to that mock: a cached OCR invoice row where `total_amount=600` / item `580` (item_amount error → blocked), and a passing case (`600/600`). Assert:
- blocked → `409`, `body.error.code === 'VERIFICATION_BLOCKED'`, `body.error.details.checks` includes `item_amount` with `expected: 580, actual: 600`.
- pass → `200`, `body.verificationSummary.status === 'pass'`, `body.verificationRisk === 'pass'`.

- [ ] **Step 2: Implement in submit route**

After the draft/last-item checks and **before** matching the approval rule:

```typescript
const invoiceCount = (await pool.query(
  'SELECT 1 FROM invoices i JOIN expense_items ei ON ei.id = i.item_id WHERE ei.report_id = $1 LIMIT 1', [id]
)).rows.length;

let verificationSummary: InvoiceVerificationSummary | null = null;
let verificationRisk: ApprovalRiskLevel | undefined;
let riskReasons: ApprovalRiskReason[] = [];
if (invoiceCount > 0) {
  verificationSummary = await runReportVerification(id, {
    force: false,
    actor: { type: 'user', id: userId, role },
    cause: 'manual',
    canSeeDuplicateDetails: false,
  });
  const risk = deriveApprovalRisk(verificationSummary);
  verificationRisk = risk.risk;
  riskReasons = risk.reasons;
  if (risk.risk === 'blocked') {
    throw new AppError(409, 'VERIFICATION_BLOCKED', '发票与明细存在阻断性差异，请先处理', {
      risk: risk.risk, reasons: risk.reasons,
      checks: collectFailingChecks(verificationSummary),
      verificationSummary,
    });
  }
}
```

At the end:
```typescript
res.json({
  message: '提交成功',
  status: ReportStatus.PENDING,
  verificationSummary,
  verificationRisk,
  riskReasons,
});
```

Add helper (module scope):
```typescript
function collectFailingChecks(s: InvoiceVerificationSummary) {
  const all = [...s.checks];
  for (const inv of s.invoices) all.push(...inv.checks);
  return all.filter((c) => !c.ok && c.severity !== 'info');
}
```

- [ ] **Step 3: Run tests → green**

```bash
pnpm --filter @sse/api test -- expenses-submit-verification
pnpm --filter @sse/api test -- expenses-verification-capture
```

- [ ] **Step 4: Commit**

```bash
git commit -am "feat(api): block submit on blocking verification diffs"
```

---

### Task 5: Approve re-check + ack narrowing

**Files:** modify `packages/api/src/routes/approvals.ts`; test `packages/api/src/__tests__/approvals-risk.test.ts`.

- [ ] **Step 1: Failing test**

Using the `approvals-pending.test.ts` mock pattern, make `withTransaction` run the callback. Stub `runReportVerification` via `jest.mock('../services/report-verifier')`. Assert:
- blocked → `409 VERIFICATION_BLOCKED`, details.checks present.
- warning without `acknowledgeVerification` → `409 VERIFICATION_ACK_REQUIRED`.
- warning with ack → `200`.
- unverified **without** ack → reaches approval and `200` (this is the narrowing).

- [ ] **Step 2: Implement in approve route**

Replace the current direct `verification_status` query + `aggregateVerificationStatus` block with:

```typescript
const invoiceCount = (await pool.query(
  'SELECT 1 FROM invoices i JOIN expense_items ei ON ei.id = i.item_id WHERE ei.report_id = $1 LIMIT 1', [reportId]
)).rows.length;

if (invoiceCount > 0) {
  const summary = await runReportVerification(reportId, {
    force: false,
    actor: { type: 'user', id: userId, role },
    cause: 'system',
    canSeeDuplicateDetails: true,
  });
  const { risk, reasons } = deriveApprovalRisk(summary);
  if (risk === 'blocked') {
    throw new AppError(409, 'VERIFICATION_BLOCKED', '存在阻断性核对差异，需驳回或由管理员复核', {
      risk, reasons, checks: collectFailingChecks(summary), verificationSummary: summary,
    });
  }
  if (risk === 'warning' && acknowledgeVerification !== true) {
    throw new AppError(409, 'VERIFICATION_ACK_REQUIRED', '存在核对差异，请确认后审批', {
      risk, reasons, checks: collectFailingChecks(summary), verificationSummary: summary,
    });
  }
  // pass / unverified / no_invoices → proceed WITHOUT ack
}
```

Remove the old `aggregateVerificationStatus` import if now unused. Keep the `verification_acknowledged` write (only happens when ack was sent).

- [ ] **Step 3: Green**

```bash
pnpm --filter @sse/api test -- approvals-risk
pnpm --filter @sse/api test -- approvals-pending
```

- [ ] **Step 4: Commit**

```bash
git commit -am "feat(api): re-check verification on approve and narrow acknowledgement"
```

---

### Task 6: Detail endpoint exposes risk

**Files:** modify `packages/api/src/routes/expenses.ts` (`buildVerificationSummary` + detail `res.json`).

- [ ] **Step 1: Compute risk once for the detail page**

Extend `buildVerificationSummary(invoices)` to also return a risk view built from stored `verificationResult` checks:

```typescript
const storedChecks = invoices.flatMap((inv) => inv.verificationResult?.checks ?? []);
const risk = deriveApprovalRisk({
  status,
  checks: storedChecks,
  invoices: invoices.map((inv) => ({ checks: inv.verificationResult?.checks ?? [] })),
});
return { status, checkedAt, summary, counts, risk: risk.risk, riskReasons: risk.reasons };
```

`ApprovalHandle.vue` already reads `data.verificationSummary`; it will now carry `risk` / `riskReasons` with no extra request.

- [ ] **Step 2: Test + commit**

```bash
pnpm --filter @sse/api test
git commit -am "feat(api): attach approval risk to expense detail summary"
```

---

### Task 7: Web components + form wiring

**Files:** create `VerificationBadge.vue`, `VerificationDiff.vue`, `.../__tests__/VerificationBadge.test.ts`, `.../ExpenseFormVerification.test.ts`; modify `ExpenseForm.vue`.

- [ ] **Step 1: `VerificationBadge.vue`** (test first)

Props `risk` (`blocked|warning|pass|unverified|undefined`) + optional `count`. Labels:
`核对中` (undefined) · `通过` (pass) · `{n} 项提醒` (warning) · `1 项阻断` (blocked) · `未识别` (unverified).
Test asserts label text for each prop.

- [ ] **Step 2: `VerificationDiff.vue`**

Props `checks: Array<{key,label,severity,expected?,actual?,message?}>`. Renders a list `label — 期望 X / 实际 Y — message`; failing (`severity==='error'`) rows highlighted. No emit.

- [ ] **Step 3: Wire `ExpenseForm.vue`**
  - Import both; render `<VerificationBadge :risk="verification?.risk" :count="warningCount" />` above the form footer and `<VerificationDiff :checks="diffChecks" />` when there are failing checks.
  - `diffChecks = computed(() => [...] )` flattening `verification.value?.checks` + `verification.value?.invoices[].checks`, keep `!ok && severity !== 'info'`.
  - Submit button: `:disabled="saving || verification?.risk === 'blocked'"` with `:title="blockedReason"`.
  - Auto-verify after upload: in `uploadInvoiceFile` on success call `void runVerification(false, 'invoice_uploaded')`.
  - Debounced re-verify on item edits: `watch(form, ...)` → when `expenseId.value && panelInvoices.value.length` schedule 1s debounce → `runVerification(false, 'items_updated')`; cancel on unmount.
  - `runVerification(force=false, cause?: 'invoice_uploaded'|'items_updated')` posts `{ force, cause }`.
  - `handleSubmit` catch: if `e.response.status === 409 && e.response.data.error.code === 'VERIFICATION_BLOCKED'`, set `verification.value = details.verificationSummary` (so the diff renders) and `error.value = message`; don't navigate.
  - `handleSubmit` success: no change.

- [ ] **Step 4: Tests**
  - `ExpenseFormVerification.test.ts`: mount with mocked `api`; give a blocked `verification` via the load path; assert submit button disabled. Simulate 409 on submit → diff rows appear, no router push.
  - Run `pnpm --filter @sse/web test -- ExpenseFormVerification VerificationBadge`.

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(web): auto-verify form and block submit on verification diffs"
```

---

### Task 8: Approval UI shows concrete diffs

**Files:** modify `Approvals.vue`, `ApprovalHandle.vue`; update `Approvals.test.ts`.

- [ ] **Step 1: `Approvals.vue`**
  - Store `ackChecks` from `err.response.data.error.details?.checks ?? []`.
  - In the ack dialog render `<VerificationDiff :checks="ackChecks" />` instead of the single generic line.
  - If `code === 'VERIFICATION_BLOCKED'`: hide the acknowledge checkbox and show “需驳回或联系管理员复核”, no confirm-through button.

- [ ] **Step 2: `ApprovalHandle.vue`**
  - Pre-check uses `verification.value?.risk` when present (`blocked` → alert + no dialog; `warning` → dialog with diff; else approve).
  - On 409, populate the diff from `details.checks` and, for blocked, show the diff without the ack checkbox.

- [ ] **Step 3: Update `Approvals.test.ts`**
  - Keep the existing two tests; add: 409 with `details.checks` renders the check messages; `VERIFICATION_BLOCKED` hides the checkbox.
  - Run `pnpm --filter @sse/web test -- Approvals`.

- [ ] **Step 4: Commit**

```bash
git commit -am "feat(web): show concrete verification diffs in approval dialog"
```

---

### Task 9: Full verification + docs

- [ ] **Step 1: Run everything**

```bash
pnpm -r test
pnpm -r build
```
Expected: all packages green (baseline: web 27 files / 156 tests; api 315; core 75). New suites added on top.

- [ ] **Step 2: Update process doc**

Edit `docs/2026-12-01-sse-process.md` §4.3 C1 row → ✅ with: commit range, test counts, and the cause-mapping note (no migration).

- [ ] **Step 3: Final commit**

```bash
git add docs/2026-12-01-sse-process.md docs/superpowers/plans/2026-12-01-stage-c1-auto-verification-risk.md
git commit -m "docs: record stage C1 completion"
```

---

## Verification checklist

- [ ] `deriveApprovalRisk` unit-tested for pass/no_invoices/blocked(duplicate)/blocked(item_amount)/warning/unverified/error.
- [ ] `/verify`, submit, approve all call `runReportVerification` (single source of truth).
- [ ] Submit: blocked → 409 with `details.checks`; warning/unverified/pass → 200 with `verificationSummary` + `verificationRisk`.
- [ ] Approve: blocked → 409 no-ack; warning → ack required; unverified/pass → no ack.
- [ ] A ¥600 invoice against a ¥580 item returns `item_amount` check `expected:580, actual:600` and is `blocked`.
- [ ] Duplicate invoice blocks even though `verifyInvoices` marks it `warning`.
- [ ] `unverified` never asks for a generic acknowledgement.
- [ ] No migration; `verification_runs.cause` stays within the 024 allowlist.
- [ ] `pnpm -r build` and `pnpm -r test` pass; reviewer has no CRITICAL/HIGH.

## Known gaps (deferred)

- Approver notification body with the risk summary (§6.3 step 5) → C4 notifications.
- Approval **list** risk badge / filters / batch (§6.4) → **C2**.
- “审批打开时若 checkedAt 早于报告更新时间则重跑” is implemented as: approve always re-runs when invoices exist (cheap with cached OCR); the open-time check is not added (covered by the approve re-run).
