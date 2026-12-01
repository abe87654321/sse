# Stage C3: Expense Policy Precheck Implementation Plan

> **For agentic workers:** superpowers:subagent-driven-development or executing-plans. Checkbox (`- [ ]`) syntax.
> **Execution:** TDD → spec review → code quality review → GATE 2 (commit) → update `docs/2026-12-01-sse-process.md`.

**Goal:** Add machine-readable company expense policies, evaluate them deterministically before submit, surface the result in the form and approval detail, and block submits only on hard (`blocking`) rules. Empty policy table / evaluation failure must never block.

**Source design:** `docs/2026-11-29-sse-intelligent-experience-design.md` §6.8, §7.5, §8.8, §8.9; roadmap C3.

**Architecture:**
- **DB:** migration `031_expense_policies.sql` (table per §7.5) + `PgExpensePolicyRepo.listActive(asOf)`.
- **Core (pure):** `evaluatePolicies({ policies, departmentId, items })` selects the most specific rule per `rule_type` and returns `{ status, checks, policyVersions }`. No DB, no LLM.
- **API:** `services/policy-check.ts` loads report items + invoice presence + reporter department, lists active policies, calls the evaluator; degrades to `pass` on empty table or error. `POST /expenses/:id/policy-check` exposes it; submit runs it and turns `blocked` into 409 `POLICY_BLOCKED`.
- **Web:** `PolicyCheckList.vue` shows 通过/提醒/阻断 + versions; wired into `ExpenseForm` (blocked disables submit) and `ApprovalHandle` (policy group).
- **Flag:** `POLICY_PRECHECK` (server, default off) gates evaluation/enforcement; `VITE_POLICY_PRECHECK` (web build) gates the UI. Off → degraded pass, no behaviour change.

**Tech Stack:** TypeScript, Express 4, PostgreSQL, Jest + ts-jest, Vue 3 + Vitest.

**Exit criteria (process doc):** policy version traceability (`policyId+version`); empty table / eval failure never blocks; `warning` first, hard rules `blocking`.

---

## File Structure

**Create**
- `packages/db/src/migrations/031_expense_policies.sql`
- `packages/db/src/repositories/pg-expense-policy-repo.ts`
- `packages/db/src/__tests__/migration-031.test.ts`
- `packages/db/src/__tests__/pg-expense-policy-repo.test.ts`
- `packages/core/src/services/policy-evaluator.ts`
- `packages/core/src/services/__tests__/policy-evaluator.test.ts`
- `packages/api/src/services/policy-check.ts`
- `packages/api/src/__tests__/expenses-policy-check.test.ts`
- `packages/api/src/__tests__/expenses-submit-policy.test.ts`
- `packages/web/src/components/PolicyCheckList.vue`
- `packages/web/src/components/__tests__/PolicyCheckList.test.ts`

**Modify**
- `packages/shared/src/types/` (new `expense-policy.ts`) + `types/index.ts`
- `packages/core/src/services/index.ts`
- `packages/db/src/repositories/index.ts`
- `packages/api/src/routes/expenses.ts` (policy-check route + submit gate)
- `packages/web/src/pages/ExpenseForm.vue`, `ApprovalHandle.vue`
- `docs/2026-12-01-sse-process.md`

**Must stay green**
- `packages/api/src/__tests__/expenses-submit-verification.test.ts`, `approvals-risk.test.ts`
- `packages/web/src/pages/__tests__/ExpenseFormVerification.test.ts`, `Approvals.test.ts`

---

## Design decisions (locked)

1. **Rule types + pragmatic evaluation (no LLM):**
   - `single_limit { amount }` → each item `amount > amount` fails.
   - `category_cap { categoryId, perItemLimit }` → items in that category over `perItemLimit` fail (monthly limit deferred).
   - `receipt_required { amountThreshold }` → items over threshold with no invoice fail.
   - `per_diem { dailyLimit }` → items over `dailyLimit` fail (city tiers/nights deferred).
   - `weekend { allow, requiresReason }` → Saturday/Sunday items fail when `allow=false`; when `allow=true && requiresReason`, weekend items missing a description are `warning`.
2. **Scope specificity:** `category(3) > department(2) > global(1)`. For each `rule_type`, keep only the most specific applicable rule (tie → highest `version`). `scope_id` must match (`category` = item category present in report; `department` = reporter `department_id`).
3. **Severity** comes from the policy row (`info|warning|blocking`), not the rule type. Status: any `blocking` → `blocked`; else any `warning` → `warning`; else `pass` (info does not change status).
4. **Failure is non-blocking:** flag off / table empty / evaluation exception → `{ status:'pass', checks:[], policyVersions:[], degraded:true }`.
5. **Traceability:** `policyVersions: {policyId, version}[]` for every applied rule is returned and shown in the UI. Persisting the submit-time version into the report snapshot is **deferred** (documented gap); the approval detail shows a live check.
6. **`warning` does not require ack in C3** (submit allowed). `blocking` → 409 `POLICY_BLOCKED`. Policy ack (`POLICY_ACK_REQUIRED`) is deferred to avoid widening the C1/C2 ack surface.
7. **Admin CRUD not in C3** (process doc scope). Repo exposes `listActive`/`listAll`; policies are seeded via SQL/admin tooling later.
8. **No result persistence table**; `ai_runs` is not used (policies are deterministic business data, per §7.3).

---

### Task 1: Shared types + migration + repo

**Files:** create `packages/shared/src/types/expense-policy.ts`, migration, repo, tests; modify `types/index.ts`, `repositories/index.ts`.

- [ ] **Step 1: Shared types**

```typescript
export type PolicyScope = 'global' | 'department' | 'category';
export type PolicyRuleType = 'per_diem' | 'category_cap' | 'receipt_required' | 'single_limit' | 'weekend';
export type PolicySeverity = 'info' | 'warning' | 'blocking';
export type PolicyCheckStatus = 'pass' | 'warning' | 'blocked';

export type ExpensePolicy = {
  id: string; name: string; scope: PolicyScope; scopeId?: string | null;
  ruleType: PolicyRuleType; params: Record<string, unknown>; severity: PolicySeverity;
  version: number; effectiveFrom: string; effectiveTo?: string | null; isActive: boolean;
};

export type PolicyCheck = {
  code: string; label: string; severity: PolicySeverity; message: string;
  expected?: string | number; actual?: string | number;
  policyId?: string; policyVersion?: number;
};

export type PolicyVersionRef = { policyId: string; version: number };
export type PolicyCheckResult = {
  status: PolicyCheckStatus; checks: PolicyCheck[];
  policyVersions: PolicyVersionRef[]; degraded?: boolean;
};
```

Export from `types/index.ts`.

- [ ] **Step 2: Migration `031_expense_policies.sql`** (verbatim §7.5 + index). Migration test asserts the table, CHECKs, and active index.

- [ ] **Step 3: `PgExpensePolicyRepo`**

```typescript
export class PgExpensePolicyRepo {
  async listActive(asOf: string, db: Queryable = pool): Promise<ExpensePolicy[]> { ... }
  async listAll(db: Queryable = pool): Promise<ExpensePolicy[]> { ... }
}
```
`listActive`: `WHERE is_active = true AND effective_from <= $1 AND (effective_to IS NULL OR effective_to >= $1) ORDER BY scope, rule_type, version DESC`.

- [ ] **Step 4: Tests + build + commit**

```bash
pnpm --filter @sse/db test -- migration-031 pg-expense-policy-repo
pnpm --filter @sse/shared build && pnpm --filter @sse/db build
git commit -am "feat(db): add expense policies table and repo"
```

---

### Task 2: Core `evaluatePolicies` (pure, TDD)

**Files:** create `packages/core/src/services/policy-evaluator.ts` + test; export from `services/index.ts`.

- [ ] **Step 1: Failing test** — cover each rule type, scope specificity (category overrides global), status mapping (blocked/warning/pass), `policyVersions`, empty policies → pass.

```typescript
const policy = (over) => ({
  id: 'p1', name: 'x', scope: 'global', scopeId: null, ruleType: 'single_limit',
  params: { amount: 3000 }, severity: 'blocking', version: 1,
  effectiveFrom: '2026-01-01', effectiveTo: null, isActive: true, ...over,
});

evaluatePolicies({ policies: [], departmentId: null, items: [item(5000)] }) // pass
evaluatePolicies({ policies: [policy({})], items: [item(5000)] }).status // blocked
// category scope overrides global for same rule_type
// receipt_required + no invoice, weekend, per_diem, category_cap
```

`item()` helper: `{ categoryId: 'c1', amount, expenseDate, description, hasInvoice }`.

- [ ] **Step 2: Implement**

```typescript
export type PolicyItem = {
  id?: string; categoryId: string; amount: number;
  expenseDate?: string; description?: string; hasInvoice?: boolean;
};
export function evaluatePolicies(input: {
  policies: ExpensePolicy[]; departmentId?: string | null; items: PolicyItem[];
}): { status: PolicyCheckStatus; checks: PolicyCheck[]; policyVersions: PolicyVersionRef[] }
```

Selection by specificity, then per-rule evaluation (see decisions).

- [ ] **Step 3: Green + commit**

```bash
pnpm --filter @sse/core test -- policy-evaluator
git commit -am "feat(core): deterministic expense policy evaluator"
```

---

### Task 3: API policy-check service + route

**Files:** create `packages/api/src/services/policy-check.ts`; modify `packages/api/src/routes/expenses.ts`; test `expenses-policy-check.test.ts`.

- [ ] **Step 1: Service**

```typescript
export async function runPolicyCheck(reportId: string): Promise<PolicyCheckResult> {
  if (process.env.POLICY_PRECHECK !== 'true') return degraded();
  try {
    // report + items; invoice presence; reporter.department_id; listActive(asOf)
    if (policies.length === 0) return degraded();
    return evaluatePolicies({ policies, departmentId, items });
  } catch { return degraded(); }
}
```
`degraded()` = `{ status:'pass', checks:[], policyVersions:[], degraded:true }`.

- [ ] **Step 2: Route** `POST /expenses/:id/policy-check`

Access: `assertReportAccess` (owner / current approver / admin — existing helper). Response is the service result (HTTP 200 even when `blocked`).

- [ ] **Step 3: Route test** — `jest.mock('../services/policy-check')`; assert 200 with blocked payload, degraded payload, and 403/404 for unauthorised/missing.

- [ ] **Step 4: Green + commit**

```bash
pnpm --filter @sse/api test -- expenses-policy-check
git commit -am "feat(api): expose expense policy check endpoint"
```

---

### Task 4: Submit gate on blocking policies

**Files:** modify `packages/api/src/routes/expenses.ts` (`/:id/submit`); test `expenses-submit-policy.test.ts`.

- [ ] **Step 1: Failing test** — mock `runPolicyCheck`:
  - `blocked` → `409 POLICY_BLOCKED`, `details.checks` present.
  - `warning` → `200`, body has `policyStatus:'warning'`, `policyChecks`, `policyVersions`.
  - degraded/pass → `200`.

- [ ] **Step 2: Implement** after the C1 verification gate, before matching the approval rule:

```typescript
const policy = await runPolicyCheck(id);
if (policy.status === 'blocked') {
  throw new AppError(409, 'POLICY_BLOCKED', '存在政策阻断项，请先处理', {
    status: policy.status, checks: policy.checks, policyVersions: policy.policyVersions,
  });
}
```
Add `policyStatus`, `policyChecks`, `policyVersions` to the submit response.

- [ ] **Step 3: Green + commit**

```bash
pnpm --filter @sse/api test -- expenses-submit-policy expenses-submit-verification
git commit -am "feat(api): block submit on blocking expense policies"
```

---

### Task 5: Web policy list + wiring

**Files:** create `PolicyCheckList.vue` + test; modify `ExpenseForm.vue`, `ApprovalHandle.vue`.

- [ ] **Step 1: `PolicyCheckList.vue`** — props `status`, `checks`, `policyVersions`, `degraded`. Renders `政策预检：通过 / N 项提醒 / N 项阻断`; list checks with severity; show versions `v{n}`; degraded → “政策检查暂不可用”. Test each status.

- [ ] **Step 2: `ExpenseForm.vue`**
  - `policyResult` ref; `policyEnabled = import.meta.env.VITE_POLICY_PRECHECK === 'true'`.
  - After save (when `expenseId`) and on submit 409, call `POST /expenses/:id/policy-check` and store.
  - Render `<PolicyCheckList v-if="policyResult" ... />` near the verification bar.
  - Disable submit when `policyResult.status === 'blocked'`.
  - On 409 `POLICY_BLOCKED`, set `policyResult` from `details` and show error.
- [ ] **Step 3: `ApprovalHandle.vue`** — when `VITE_POLICY_PRECHECK`, call policy-check on load and render `PolicyCheckList` under the verification panel.
- [ ] **Step 4: Tests** — `PolicyCheckList.test.ts`; extend `ExpenseFormVerification.test.ts` (or new `ExpenseFormPolicy.test.ts`) to assert blocked disables submit and the list renders. Run `pnpm --filter @sse/web test -- PolicyCheckList ExpenseForm`.
- [ ] **Step 5: Commit**

```bash
git commit -am "feat(web): show expense policy precheck in form and approval"
```

---

### Task 6: Full verification + docs

- [ ] **Step 1:** `pnpm -r build`; `pnpm -r --workspace-concurrency=1 test` (Web build: set `TEMP/TMP` inside workspace on Windows).
- [ ] **Step 2:** Update `docs/2026-12-01-sse-process.md` §4.3 C3 → ✅ + §4.6 with table, flags (`POLICY_PRECHECK`, `VITE_POLICY_PRECHECK`), rule semantics, simplifications, deferred items, test counts.
- [ ] **Step 3:** Commit docs.

---

## Verification checklist

- [ ] Migration 031 creates `expense_policies` with scope/rule_type/severity CHECKs + active index.
- [ ] `evaluatePolicies` covers all 5 rule types, scope specificity, status, versions; empty → pass.
- [ ] `POST /expenses/:id/policy-check` returns `{status,checks,policyVersions,degraded}`; empty/error → degraded pass.
- [ ] Submit: `blocking` → 409 `POLICY_BLOCKED`; `warning` → allowed with policy fields in response.
- [ ] Flag off → degraded pass everywhere (no behaviour change).
- [ ] Web shows policy group; blocked disables submit.
- [ ] `pnpm -r build` + serial `pnpm -r test` green; reviewer no CRITICAL/HIGH.

## Known gaps (deferred)

- Persisting submit-time policy versions into the report/approval snapshot (detail uses a live check).
- Policy `warning` acknowledgement (`POLICY_ACK_REQUIRED`).
- Admin CRUD for policies; `per_diem` city tiers/nights; `category_cap` monthly limit.
