-- 032_payment_audit_restrict.sql
-- Stage C5: protect financial/approval evidence from accidental user deletion.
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
