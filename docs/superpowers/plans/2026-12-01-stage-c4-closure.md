# Stage C4: Notification Deep Links, Withdraw, Copy-to-New Implementation Plan

> **For agentic workers:** subagent-driven-development or executing-plans. Checkbox (`- [ ]`).
> **Execution:** TDD → spec review → code quality review → GATE 2 (commit) → update `docs/2026-12-01-sse-process.md`.

**Goal:** Close the loop: (1) notifications carry `report_id` so clicking opens the right document (approver → `/approvals/:id`, applicant → `/expenses/:id`); (2) `POST /expenses/:id/withdraw` lets the owner pull back a submission that no one has acted on yet; (3) “复制为一单” clones a report into a new draft (dates = today, no invoices).

**Source design:** `docs/2026-11-29-sse-intelligent-experience-design.md` §6.7.1–6.7.3, §7.4, §8.4.

**Architecture:**
- **No migration.** `notification_logs.report_id` already exists (nullable since `002`). We surface it: `NotificationLog.report_id` → repo map/create → engine `SendOptions.reportId` → message builders.
- **Withdraw** is an API route using `withTransaction`: lock report, verify status `pending` and every `approval_records.result = 'pending'`, delete the pending records, reset to `draft`, audit, notify the approvers.
- **Copy** is front-end + existing detail endpoint. A pure util builds the clone (today's date, no invoices) and passes it via `sessionStorage` to `ExpenseForm`.

**Tech Stack:** TypeScript, Express 4, PostgreSQL, Jest + ts-jest, Vue 3 + Vitest.

**Exit criteria (process doc):** deep links jump correctly; withdraw boundary correct (only when nobody approved); copy keeps items/category/amount and omits invoices.

---

## File Structure

**Create**
- `packages/web/src/utils/expense-copy.ts`
- `packages/web/src/utils/__tests__/expense-copy.test.ts`
- `packages/api/src/__tests__/expenses-withdraw.test.ts`
- `packages/web/src/pages/__tests__/Notifications.test.ts`

**Modify**
- `packages/shared/src/types/notification-log.ts` (+ `report_id?`)
- `packages/shared/src/enums/notification-trigger.ts` (+ `WITHDRAWN`)
- `packages/notifications/src/events.ts` (+ `reportId`, `expenseWithdrawnMessage`)
- `packages/notifications/src/notification-engine.ts` (`SendOptions.reportId`)
- `packages/notifications/src/__tests__/events.test.ts`
- `packages/db/src/repositories/pg-notification-repo.ts` (map/create `report_id`)
- `packages/db/src/__tests__/pg-notification-repo*.test.ts` (if present)
- `packages/api/src/services/notifications.ts` (pass `reportId`)
- `packages/api/src/routes/approvals.ts`, `packages/api/src/routes/expenses.ts` (pass report id; withdraw route; viewerActions)
- `packages/web/src/pages/Notifications.vue` (click → route)
- `packages/web/src/pages/ExpenseDetail.vue` (withdraw + copy buttons)
- `packages/web/src/pages/ExpenseForm.vue` (consume copy payload)
- `docs/2026-12-01-sse-process.md`

---

## Design decisions (locked)

1. **Deep-link routing rule (web):** notification `type ∈ {approval_reminder, escalation, withdrawn}` → `/approvals/:report_id`; otherwise if `report_id` → `/expenses/:report_id`; no `report_id` → stay. Mark read before navigating.
2. **`report_id` is surfaced as snake_case** (repo returns raw row map), matching the existing web style (`read_at`, `created_at`).
3. **Withdraw is owner-only** in C4 (admin force is P2). Preconditions: report `pending`, ≥1 approval record, **all** records `pending`. Otherwise `409 WITHDRAW_NOT_ALLOWED`. Non-owner `403 FORBIDDEN`.
4. **Withdraw side effects:** delete approval records in the transaction, set `status='draft', current_step=0, submitted_at=NULL`, audit `expense.withdraw`, send in-app `withdrawn` notification to each distinct approver with `reportId`.
5. **Copy** drops invoices/attachments and OCR; only `title`, `categoryId`, `amount`, `description` are kept; `expenseDate` = today. Payload travels via `sessionStorage` key `sse:expense-copy` and is consumed on `ExpenseForm` mount (only for new drafts, and only when no local draft was restored).
6. New notification type `withdrawn` is additive; `notification_logs.type` has no CHECK constraint, so no migration.

---

### Task 1: Notification deep-link plumbing

**Files:** shared log/trigger, notifications events + engine + test, db notification repo, api notification service, callers.

- [ ] **Step 1: Shared + events test (red)**

- `NotificationLog`: add `report_id?: string`.
- `NotificationTriggerType`: add `WITHDRAWN = 'withdrawn'`.
- `events.ts`: builders take `report: { id?: string; serialNo: string; title: string }` and include `reportId: report.id`. Add:

```typescript
export function expenseWithdrawnMessage(report: { id?: string; serialNo: string; title: string }): NotificationMessage {
  return {
    type: NotificationTriggerType.WITHDRAWN,
    title: '报销单已撤回',
    body: `申请人撤回了报销单 ${report.serialNo}「${report.title}」，无需继续审批。`,
    channels: [],
    reportId: report.id,
  };
}
```
Add `reportId?: string` to `NotificationMessage`. Update `events.test.ts` to assert `reportId` and the withdrawn message.

- [ ] **Step 2: Engine + repo**

- `SendOptions.reportId?`; in `send`, pass `report_id: options.reportId` to `notificationRepo.create`.
- `pg-notification-repo`: `mapNotification` returns `report_id: row.report_id ?? undefined`; `create` INSERTs `report_id`.
- `api/services/notifications.ts`: pass `{ emailBody, sms, reportId: message.reportId }` to `engine.send`.
- Callers pass `id`: approvals `notifyApproved(report)` → `expenseApprovedMessage({ id: report.id, ... })`; reject → same; expenses payment → `paymentPaidMessage({ id: report.id, ... })`.

- [ ] **Step 3: Green + commit**

```bash
pnpm --filter @sse/shared build
pnpm --filter @sse/notifications test -- events
pnpm --filter @sse/api test -- payment-receipt-history
git commit -am "feat(notifications): carry report id for deep links"
```

---

### Task 2: Withdraw API + viewer actions

**Files:** `packages/api/src/routes/expenses.ts`; test `expenses-withdraw.test.ts`.

- [ ] **Step 1: Failing test**

Mock `@sse/db` (pattern of `expenses-submit-policy.test.ts`) + `../services/notifications` + `../services/audit`. Cases:
- owner, pending, all records pending → `200 {status:'draft'}`; asserts `DELETE FROM approval_records` and `UPDATE ... status='draft'`, notify called per approver.
- a record already `approved` → `409 WITHDRAW_NOT_ALLOWED`.
- report status `approved` → `409`.
- non-owner → `403`.

- [ ] **Step 2: Implement**

```typescript
router.post('/:id/withdraw', asyncWrap(async (req, res) => {
  const report = await expenseRepo.findById(req.params.id);
  if (!report) throw new AppError(404, 'NOT_FOUND', '报销单不存在');
  if (report.userId !== req.user!.userId) throw new AppError(403, 'FORBIDDEN', '只能撤回自己的报销单');
  let approverIds: string[] = [];
  await withTransaction(pool, async (client) => {
    const { rows: locked } = await client.query('SELECT status FROM expense_reports WHERE id = $1 FOR UPDATE', [report.id]);
    if (locked[0]?.status !== ReportStatus.PENDING) throw new AppError(409, 'WITHDRAW_NOT_ALLOWED', '当前状态不能撤回');
    const { rows: records } = await client.query('SELECT id, approver_id, result FROM approval_records WHERE report_id = $1 FOR UPDATE', [report.id]);
    if (records.length === 0) throw new AppError(409, 'WITHDRAW_NOT_ALLOWED', '没有可撤回的审批步骤');
    if (records.some((r: any) => r.result !== ApprovalResult.PENDING)) {
      throw new AppError(409, 'WITHDRAW_NOT_ALLOWED', '已有人审批过，请联系审批人驳回');
    }
    approverIds = [...new Set(records.map((r: any) => r.approver_id).filter(Boolean))];
    await client.query('DELETE FROM approval_records WHERE report_id = $1', [report.id]);
    await client.query(
      "UPDATE expense_reports SET status = 'draft', current_step = 0, submitted_at = NULL, updated_at = NOW() WHERE id = $1",
      [report.id],
    );
  });
  await auditFromRequest(req, {
    source: 'api', action: 'expense.withdraw', entityType: 'expense_report',
    entityId: report.id, outcome: 'success', details: { serialNo: report.serialNo },
  });
  for (const approverId of approverIds) {
    void sendNotificationSafe(approverId, expenseWithdrawnMessage({ id: report.id, serialNo: report.serialNo, title: report.title }));
  }
  res.json({ status: ReportStatus.DRAFT });
}));
```

- [ ] **Step 3: viewerActions** — add to the detail route:

```typescript
const canWithdraw = !isAuditor && isOwner && isPending &&
  records.length > 0 && records.every((r: any) => r.result === ApprovalResult.PENDING);
const canCopy = !isAuditor && isOwner;
// viewerActions: { ..., canWithdraw, canCopy }
```

- [ ] **Step 4: Green + commit**

```bash
pnpm --filter @sse/api test -- expenses-withdraw
git commit -am "feat(api): add owner withdraw and copy viewer actions"
```

---

### Task 3: Web notification deep links

**Files:** `packages/web/src/pages/Notifications.vue`; test.

- [ ] **Step 1: Failing test** — fixture with `report_id` + `type='approved'` → clicking calls `PUT /notifications/:id/read` and navigates `/expenses/:id`; `type='approval_reminder'` → `/approvals/:id`; no `report_id` → no navigation.
  Mock `vue-router` `useRouter().push`.

- [ ] **Step 2: Implement** — `readNotification(n)` marks read, then:

```typescript
const approverTypes = new Set(['approval_reminder', 'escalation', 'withdrawn'])
if (n.report_id) {
  router.push(approverTypes.has(n.type) ? `/approvals/${n.report_id}` : `/expenses/${n.report_id}`)
}
```
Add `withdrawn` to the icon `typeConfig`.

- [ ] **Step 3: Green + commit**

```bash
pnpm --filter @sse/web test -- Notifications
git commit -am "feat(web): deep-link notifications to the related document"
```

---

### Task 4: Withdraw button + copy-to-new

**Files:** `packages/web/src/utils/expense-copy.ts` + test, `ExpenseDetail.vue`, `ExpenseForm.vue`.

- [ ] **Step 1: Copy util (TDD)**

```typescript
export const EXPENSE_COPY_KEY = 'sse:expense-copy';
export type ExpenseCopy = { title: string; items: Array<{ categoryId: string; amount: number; description: string; expenseDate: string }> };
export function buildExpenseCopy(source, today: string): ExpenseCopy { /* date=today, keep category/amount/description, drop invoices */ }
export function saveExpenseCopy(copy: ExpenseCopy): void
export function loadExpenseCopy(): ExpenseCopy | null
export function clearExpenseCopy(): void
```
Test: dates = today, no invoice keys, amounts/categories preserved.

- [ ] **Step 2: `ExpenseDetail.vue`**
  - `viewerActions` type add `canWithdraw?`, `canCopy?`.
  - Header: `<button v-if="viewerActions.canWithdraw" ... @click="confirmAction='withdraw'">撤回</button>` and `<button v-if="viewerActions.canCopy" ... @click="copyToNew">复制为一单</button>`.
  - Add `withdraw` to confirm dialog (no input) → `POST /expenses/:id/withdraw`; on success reload; 409/403 → alert message.
  - `copyToNew()` builds payload from `report.items` (categoryId/amount/description) + title with today, `saveExpenseCopy`, `router.push('/expenses/new')`.

- [ ] **Step 3: `ExpenseForm.vue`** — in `onMounted`, after draft restore, if `isDraftEnabled()` and `!draftRestored` and `route.params.id` empty, `const copy = loadExpenseCopy(); if (copy) { form.title=copy.title; form.items=copy.items; clearExpenseCopy(); draftRestored=false }`. Ensure no invoice/pendingInvoiceFile set.

- [ ] **Step 4: Tests + commit**

```bash
pnpm --filter @sse/web test -- expense-copy
git commit -am "feat(web): withdraw and copy-to-new draft flows"
```

---

### Task 5: Full verification + docs

- [ ] `pnpm -r build`; `pnpm -r --workspace-concurrency=1 test` (Web: `TEMP/TMP` inside workspace on Windows). If API workers flake, use `pnpm --filter @sse/api exec jest --runInBand`.
- [ ] Update `docs/2026-12-01-sse-process.md` §4.3 C4 → ✅ + §4.7 (what shipped, deep-link rule, withdraw boundaries, deferred admin-force withdraw, test counts).
- [ ] Commit docs.

---

## Verification checklist

- [ ] `NotificationLog.report_id` flows end-to-end: builder → service → engine → repo → `GET /notifications`.
- [ ] Notification click routes approver vs applicant correctly and marks read.
- [ ] Withdraw: owner+pending+all-pending → draft, records deleted, audit + approver notified; decided/other statuses → 409; non-owner → 403.
- [ ] Copy: title/items/category/amount/description kept, dates today, invoices absent.
- [ ] `pnpm -r build` + tests green; reviewer no CRITICAL/HIGH.

## Known gaps (deferred)

- Admin force-withdraw with reason (design P2).
- Copied drafts explicitly drop invoices; attaching new invoices still happens via the normal form upload path.
- Notification “link” column for non-report system pages is not added (report_id covers C4).
