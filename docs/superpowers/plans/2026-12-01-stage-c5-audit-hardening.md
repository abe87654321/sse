# Stage C5: Audit Hardening — Tombstone User Deletion Implementation Plan

> **For agentic workers:** subagent-driven-development or executing-plans. Checkbox (`- [ ]`).
> **Execution:** TDD → spec review → code quality review → GATE 2 (commit) → update `docs/2026-12-01-sse-process.md`.

**Goal:** Make “hard delete user” safe for audit: **never physically delete paid/approved evidence**. Replace the destructive `hardDelete`/`cascadeDelete` paths with a **tombstone**: erase PII on the user row, delete only unprotected drafts, keep paid/approved reports + approval + payment-audit rows pointing at the tombstone, and add FK `RESTRICT`s so evidence can’t be accidentally removed.

**Decision (locked by user):** hard-deleting a user **keeps paid reports** via **tombstone** (not FK-to-NULL, not full purge).

**Source:** `docs/2026-12-01-sse-process.md` C5; `021_guard_report_deletion.sql`; `pg-user-repo.ts`; `2026-07-28-user-deletion-design.md`.

**Architecture:**
- **Migration `032_payment_audit_restrict.sql`:** explicitly set evidence references to `ON DELETE RESTRICT` (audit columns) and `users.parent_id` to `ON DELETE SET NULL`. Idempotent (drop + add constraint).
- **DB `PgUserRepo.tombstoneDelete(id)`:** one transaction; delete only drafts with no approval/payment evidence; purge login/operational PII; scrub the user row to a tombstone (same id) so NOT-NULL FKs stay valid.
- **API admin route:** `type=hard` (and legacy `type=cascade`) call `tombstoneDelete`; `soft` unchanged.
- **Web:** AdminUsers delete menu shows 软删除 + 永久删除（擦除身份，保留已付款单据）.

**Tech Stack:** TypeScript, Express 4, PostgreSQL, Jest + ts-jest, Vue 3 + Vitest.

**Exit criteria (process doc):** paid reports preserved; no simple FK flip; deletion path cannot destroy audit evidence.

---

## File Structure

**Create**
- `packages/db/src/migrations/032_payment_audit_restrict.sql`
- `packages/db/src/__tests__/migration-032.test.ts`
- `packages/db/src/__tests__/pg-user-repo-tombstone.test.ts`
- `packages/api/src/__tests__/admin-user-tombstone.test.ts`

**Modify**
- `packages/db/src/repositories/pg-user-repo.ts` (`tombstoneDelete`)
- `packages/api/src/routes/admin.ts` (`DELETE /users/:id`)
- `packages/web/src/pages/AdminUsers.vue` (delete menu + confirm text)
- `docs/2026-12-01-sse-process.md`

**Keep as-is**
- `cascadeDelete` may remain for internal/legacy use but the admin route no longer calls it. (If kept, mark JSDoc “destructive; bypasses guard”.)

---

## Design decisions (locked)

1. **Tombstone markers:** `name='已删除用户'`, `phone='deleted:'||id`, `email=NULL`, `password_hash='!'` (existing sentinel → login always fails), `avatar_url=NULL`, `notify_prefs=NULL`, `parent_id=NULL`, `role='employee'`, `status='deleted'`, `deleted_at=COALESCE(deleted_at, now())`.
2. **What is physically deleted:** expense reports of the user where `status='draft'` **and** no `approval_records` **and** no `payment_audit_logs` (their invoices/items first). Everything else is retained.
3. **What is retained pointing at the tombstone:** protected `expense_reports`, `expense_items`, `invoices`, `approval_records` (both as approver and on reports), `payment_audit_logs`, `payment_receipts`, snapshots.
4. **What is purged (PII/operations):** `mcp_api_keys`, `identity_mappings`, `department_approvers`, `ai_runs` (cascades `ai_feedback`), `notification_logs` for the user.
5. **No bypass flag:** `tombstoneDelete` does **not** set `sse.allow_destructive_delete`; the 021 guard still validates draft deletes.
6. **FK RESTRICT** (migration 032): `approval_records.approver_id`, `payment_audit_logs.operator_id`, `payment_receipts.uploaded_by`, `expense_reports.paid_by`, `expense_reports.payment_updated_by` → `ON DELETE RESTRICT`; `users.parent_id` → `ON DELETE SET NULL`.
7. **`hard` == tombstone.** Physical user-row removal is no longer offered (FK integrity + audit).

---

### Task 1: Migration 032 + test

**Files:** create migration + `migration-032.test.ts`.

- [ ] **Step 1: Write migration**

```sql
-- 032_payment_audit_restrict.sql
-- Protect financial/approval evidence from accidental user deletion.
-- Idempotent: drop + re-add foreign keys.

ALTER TABLE approval_records DROP CONSTRAINT IF EXISTS approval_records_approver_id_fkey;
ALTER TABLE approval_records ADD CONSTRAINT approval_records_approver_id_fkey
  FOREIGN KEY (approver_id) REFERENCES users(id) ON DELETE RESTRICT;

ALTER TABLE payment_audit_logs DROP CONSTRAINT IF EXISTS payment_audit_logs_operator_id_fkey;
ALTER TABLE payment_audit_logs ADD CONSTRAINT payment_audit_logs_operator_id_fkey
  FOREIGN KEY (operator_id) REFERENCES users(id) ON DELETE RESTRICT;

ALTER TABLE payment_receipts DROP CONSTRAINT IF EXISTS payment_receipts_uploaded_by_fkey;
ALTER TABLE payment_receipts ADD CONSTRAINT payment_receipts_uploaded_by_fkey
  FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE RESTRICT;

ALTER TABLE expense_reports DROP CONSTRAINT IF EXISTS expense_reports_paid_by_fkey;
ALTER TABLE expense_reports ADD CONSTRAINT expense_reports_paid_by_fkey
  FOREIGN KEY (paid_by) REFERENCES users(id) ON DELETE RESTRICT;

ALTER TABLE expense_reports DROP CONSTRAINT IF EXISTS expense_reports_payment_updated_by_fkey;
ALTER TABLE expense_reports ADD CONSTRAINT expense_reports_payment_updated_by_fkey
  FOREIGN KEY (payment_updated_by) REFERENCES users(id) ON DELETE RESTRICT;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_parent_id_fkey;
ALTER TABLE users ADD CONSTRAINT users_parent_id_fkey
  FOREIGN KEY (parent_id) REFERENCES users(id) ON DELETE SET NULL;
```

- [ ] **Step 2: Test (regex)**: assert each `ON DELETE RESTRICT` and `users_parent_id_fkey ... ON DELETE SET NULL`, and `DROP CONSTRAINT IF EXISTS` idempotency.
- [ ] **Step 3: Commit** `feat(db): restrict deletion of payment and approval evidence`.

---

### Task 2: `PgUserRepo.tombstoneDelete` (TDD)

**Files:** `pg-user-repo.ts`; test `pg-user-repo-tombstone.test.ts`.

- [ ] **Step 1: Failing test** (mock `pool.connect`, capture SQL):
  - begins transaction, **no** `sse.allow_destructive_delete`
  - deletes draft-only reports: SQL contains `status = 'draft'` AND `NOT EXISTS` approval/payment check
  - updates `users` with `name = '已删除用户'`, `phone = 'deleted:'`, `password_hash = '!'`
  - does **not** contain `DELETE FROM users`
  - commits, releases client

- [ ] **Step 2: Implement**

```typescript
const UNPROTECTED_DRAFTS = `SELECT er.id FROM expense_reports er
  WHERE er.user_id = $1::uuid AND er.status = 'draft'
    AND NOT EXISTS (SELECT 1 FROM approval_records ar WHERE ar.report_id = er.id)
    AND NOT EXISTS (SELECT 1 FROM payment_audit_logs pal WHERE pal.report_id = er.id)`;

async tombstoneDelete(id: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DELETE FROM invoices WHERE item_id IN (
      SELECT ei.id FROM expense_items ei WHERE ei.report_id IN (${UNPROTECTED_DRAFTS}))`, [id]);
    await client.query(`DELETE FROM expense_items WHERE report_id IN (${UNPROTECTED_DRAFTS})`, [id]);
    await client.query(`DELETE FROM expense_reports WHERE id IN (${UNPROTECTED_DRAFTS})`, [id]);
    await client.query('DELETE FROM mcp_api_keys WHERE user_id = $1::uuid', [id]);
    await client.query('DELETE FROM identity_mappings WHERE local_user_id = $1::uuid', [id]);
    await client.query('DELETE FROM department_approvers WHERE user_id = $1::uuid', [id]);
    await client.query('DELETE FROM ai_runs WHERE user_id = $1::uuid', [id]);
    await client.query('DELETE FROM notification_logs WHERE user_id = $1::uuid', [id]);
    await client.query(
      `UPDATE users SET name = '已删除用户', phone = 'deleted:' || id::text, email = NULL,
         password_hash = '!', avatar_url = NULL, notify_prefs = NULL, parent_id = NULL,
         role = 'employee', status = 'deleted', deleted_at = COALESCE(deleted_at, NOW()),
         updated_at = NOW()
       WHERE id = $1::uuid`, [id]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
```

- [ ] **Step 3: Green + commit** `feat(db): add tombstone user deletion`.

---

### Task 3: Admin route + web

**Files:** `admin.ts`, test; `AdminUsers.vue`.

- [ ] **Step 1: Route** — replace the hard/cascade branches:

```typescript
if (deleteType === 'hard' || deleteType === 'cascade') {
  await userRepo.tombstoneDelete(id);
  res.json({ message: '用户身份已永久擦除，已付款/审批单据保留' });
} else {
  await userRepo.softDelete(id);
  res.json({ message: '用户已删除', deletedAt: new Date().toISOString() });
}
```
(Remove the `getRelatedDataCount` block — tombstone no longer depends on it. Keep `getRelatedDataCount` method for display elsewhere.)

- [ ] **Step 2: Route test** (`admin-user-tombstone.test.ts`, pattern of `admin-departments.test.ts`): mock `PgUserRepo.tombstoneDelete`; `DELETE /admin/users/u1?type=hard` → 200 + tombstoneDelete called; `?type=soft` → softDelete called; unknown user → 404.

- [ ] **Step 3: Web** — delete menu becomes:
```html
<button @click="confirmDelete(u, 'soft')">软删除（离职/停用）</button>
<button @click="confirmDelete(u, 'hard')">永久删除（擦除身份，保留已付款单据）</button>
```
Remove the `cascade` option; `confirmDelete` type `'hard' | 'soft'`; hard confirm text warns that PII is erased but paid/approval records are kept; drop the `userRelatedCounts` disabled binding.

- [ ] **Step 4: Green + commit** `feat(api): tombstone users instead of destructive hard delete`.

---

### Task 4: Full verification + docs

- [ ] `pnpm -r build`; run tests — web/core/db/notifications/etc. via `pnpm -r --workspace-concurrency=1 --filter '!@sse/api' test`, API via `pnpm --filter @sse/api exec jest --runInBand` (parallel workers occasionally flake on this machine). Web build: set `TEMP/TMP` inside workspace on Windows.
- [ ] Update `docs/2026-12-01-sse-process.md`: C5 row → ✅ + §4.8 (tombstone semantics, what is kept/deleted, FK RESTRICT, deferred physical purge).
- [ ] Commit docs.

---

## Verification checklist

- [ ] Migration 032 sets evidence FKs to RESTRICT; parent_id SET NULL; idempotent.
- [ ] `tombstoneDelete` keeps paid/approved reports + approval + payment audit; deletes only unprotected drafts; scrubs PII; no `allow_destructive_delete`; no `DELETE FROM users`.
- [ ] Admin `hard`/`cascade` → tombstone; `soft` unchanged; UI shows two options.
- [ ] Build + tests green; reviewer no CRITICAL/HIGH.

## Known gaps (deferred)

- Physical user-row purge (blocked by NOT-NULL FKs by design).
- Scrubbing applicant name inside historical report **snapshots** (they remain as immutable evidence).
- Bulk/tombstoned-user reporting UI.
