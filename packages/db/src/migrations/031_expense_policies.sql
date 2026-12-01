-- 031_expense_policies.sql
-- Stage C3: machine-readable company expense policies.
-- Additive only. Safe to re-run (IF NOT EXISTS).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS expense_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('global', 'department', 'category')),
  scope_id UUID,
  rule_type TEXT NOT NULL CHECK (rule_type IN (
    'per_diem', 'category_cap', 'receipt_required', 'single_limit', 'weekend'
  )),
  params JSONB NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning'
    CHECK (severity IN ('info', 'warning', 'blocking')),
  version INTEGER NOT NULL DEFAULT 1,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (scope <> 'global' OR scope_id IS NULL),
  CHECK (scope = 'global' OR scope_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_expense_policies_active
  ON expense_policies(is_active, effective_from, effective_to);
