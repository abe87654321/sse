import { readFileSync } from 'fs';
import { join } from 'path';

const migrations = join(__dirname, '..', 'migrations');
const sql = readFileSync(join(migrations, '032_payment_audit_restrict.sql'), 'utf-8');

describe('032_payment_audit_restrict', () => {
  it('protects approval and payment evidence with ON DELETE RESTRICT', () => {
    expect(sql).toMatch(/approval_records_approver_id_fkey[\s\S]*ON DELETE RESTRICT/i);
    expect(sql).toMatch(/payment_audit_logs_operator_id_fkey[\s\S]*ON DELETE RESTRICT/i);
    expect(sql).toMatch(/payment_receipts_uploaded_by_fkey[\s\S]*ON DELETE RESTRICT/i);
    expect(sql).toMatch(/expense_reports_paid_by_fkey[\s\S]*ON DELETE RESTRICT/i);
    expect(sql).toMatch(/expense_reports_payment_updated_by_fkey[\s\S]*ON DELETE RESTRICT/i);
  });

  it('detaches parent references instead of blocking', () => {
    expect(sql).toMatch(/users_parent_id_fkey[\s\S]*ON DELETE SET NULL/i);
  });

  it('is idempotent (drops constraints before re-adding)', () => {
    expect(sql.match(/DROP CONSTRAINT IF EXISTS/g)?.length).toBe(6);
  });
});
