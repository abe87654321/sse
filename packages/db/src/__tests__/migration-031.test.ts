import { readFileSync } from 'fs';
import { join } from 'path';

const migrations = join(__dirname, '..', 'migrations');
const sql = readFileSync(join(migrations, '031_expense_policies.sql'), 'utf-8');

describe('031_expense_policies', () => {
  it('creates the expense_policies table with scoped and versioned rules', () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS expense_policies/i);
    expect(sql).toMatch(/scope TEXT NOT NULL CHECK \(scope IN \('global', 'department', 'category'\)\)/i);
    expect(sql).toMatch(/rule_type TEXT NOT NULL CHECK/i);
    expect(sql).toMatch(/'per_diem', 'category_cap', 'receipt_required', 'single_limit', 'weekend'/i);
    expect(sql).toMatch(/params JSONB NOT NULL/i);
    expect(sql).toMatch(/version INTEGER NOT NULL DEFAULT 1/i);
    expect(sql).toMatch(/is_active BOOLEAN NOT NULL DEFAULT true/i);
  });

  it('validates severity and scope/scope_id consistency', () => {
    expect(sql).toMatch(/severity TEXT NOT NULL DEFAULT 'warning'/i);
    expect(sql).toMatch(/CHECK \(severity IN \('info', 'warning', 'blocking'\)\)/i);
    expect(sql).toMatch(/CHECK \(scope <> 'global' OR scope_id IS NULL\)/i);
    expect(sql).toMatch(/CHECK \(scope = 'global' OR scope_id IS NOT NULL\)/i);
  });

  it('indexes active policies by effective window', () => {
    expect(sql).toMatch(/idx_expense_policies_active/i);
    expect(sql).toMatch(/\(is_active, effective_from, effective_to\)/i);
  });
});
