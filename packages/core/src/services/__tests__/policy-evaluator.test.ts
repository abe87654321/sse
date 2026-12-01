import { evaluatePolicies } from '../policy-evaluator';
import type { ExpensePolicy } from '@sse/shared';

const item = (over: Partial<{ categoryId: string; amount: number; expenseDate: string; description: string; hasInvoice: boolean }> = {}) => ({
  categoryId: 'c1',
  amount: 100,
  expenseDate: '2026-11-20',
  description: '费用',
  hasInvoice: true,
  ...over,
});

const policy = (over: Partial<ExpensePolicy> = {}): ExpensePolicy => ({
  id: 'p1',
  name: '规则',
  scope: 'global',
  scopeId: null,
  ruleType: 'single_limit',
  params: { amount: 3000 },
  severity: 'blocking',
  version: 1,
  effectiveFrom: '2026-01-01',
  effectiveTo: null,
  isActive: true,
  ...over,
});

describe('evaluatePolicies', () => {
  it('passes with no policies', () => {
    const result = evaluatePolicies({ policies: [], departmentId: null, items: [item({ amount: 9999 })] });
    expect(result).toEqual({ status: 'pass', checks: [], policyVersions: [] });
  });

  it('blocks single_limit violations and records the version', () => {
    const result = evaluatePolicies({
      policies: [policy({ params: { amount: 3000 } })],
      departmentId: null,
      items: [item({ amount: 5000 })],
    });
    expect(result.status).toBe('blocked');
    expect(result.checks[0]).toMatchObject({ code: 'single_limit', severity: 'blocking', expected: 3000, actual: 5000, policyId: 'p1', policyVersion: 1 });
    expect(result.policyVersions).toEqual([{ policyId: 'p1', version: 1 }]);
  });

  it('passes when under the limit', () => {
    const result = evaluatePolicies({
      policies: [policy({ params: { amount: 3000 } })],
      departmentId: null,
      items: [item({ amount: 1000 })],
    });
    expect(result.status).toBe('pass');
    expect(result.checks).toHaveLength(0);
  });

  it('maps warning severity to status warning', () => {
    const result = evaluatePolicies({
      policies: [policy({ severity: 'warning', params: { amount: 3000 } })],
      departmentId: null,
      items: [item({ amount: 5000 })],
    });
    expect(result.status).toBe('warning');
  });

  it('prefers the most specific matching rule per rule type', () => {
    const globalRule = policy({ id: 'global', scope: 'global', params: { amount: 5000 }, severity: 'blocking' });
    const categoryRule = policy({
      id: 'cat', scope: 'category', scopeId: 'c1', params: { amount: 1000 }, severity: 'blocking', version: 3,
    });
    const result = evaluatePolicies({
      policies: [globalRule, categoryRule],
      departmentId: null,
      items: [item({ categoryId: 'c1', amount: 2000 })],
    });
    expect(result.status).toBe('blocked');
    expect(result.checks[0].policyId).toBe('cat');
    expect(result.policyVersions).toEqual([{ policyId: 'cat', version: 3 }]);
  });

  it('ignores a category rule for a category not present', () => {
    const result = evaluatePolicies({
      policies: [policy({ scope: 'category', scopeId: 'c2', params: { amount: 100 }, severity: 'blocking' })],
      departmentId: null,
      items: [item({ categoryId: 'c1', amount: 500 })],
    });
    expect(result.status).toBe('pass');
  });

  it('applies department-scoped rules only to the matching department', () => {
    const deptRule = policy({ scope: 'department', scopeId: 'd1', severity: 'warning', params: { amount: 100 } });
    const match = evaluatePolicies({ policies: [deptRule], departmentId: 'd1', items: [item({ amount: 500 })] });
    const noMatch = evaluatePolicies({ policies: [deptRule], departmentId: 'd2', items: [item({ amount: 500 })] });
    expect(match.status).toBe('warning');
    expect(noMatch.status).toBe('pass');
  });

  it('requires a receipt above the threshold', () => {
    const rule = policy({ ruleType: 'receipt_required', params: { amountThreshold: 500 }, severity: 'blocking' });
    const missing = evaluatePolicies({ policies: [rule], departmentId: null, items: [item({ amount: 600, hasInvoice: false })] });
    const present = evaluatePolicies({ policies: [rule], departmentId: null, items: [item({ amount: 600, hasInvoice: true })] });
    expect(missing.status).toBe('blocked');
    expect(missing.checks[0]).toMatchObject({ code: 'receipt_required', expected: 500, actual: 600 });
    expect(present.status).toBe('pass');
  });

  it('applies per_diem and category_cap limits', () => {
    const perDiem = evaluatePolicies({
      policies: [policy({ ruleType: 'per_diem', params: { dailyLimit: 400 }, severity: 'warning' })],
      departmentId: null,
      items: [item({ amount: 600 })],
    });
    expect(perDiem.status).toBe('warning');

    const cap = evaluatePolicies({
      policies: [policy({ ruleType: 'category_cap', scope: 'category', scopeId: 'c1', params: { categoryId: 'c1', perItemLimit: 500 }, severity: 'warning' })],
      departmentId: null,
      items: [item({ categoryId: 'c1', amount: 700 })],
    });
    expect(cap.status).toBe('warning');
    expect(cap.checks[0].code).toBe('category_cap');
  });

  it('flags weekend spending and missing reasons', () => {
    const disallow = evaluatePolicies({
      policies: [policy({ ruleType: 'weekend', params: { allow: false }, severity: 'warning' })],
      departmentId: null,
      items: [item({ expenseDate: '2026-11-21', amount: 100 })],
    });
    expect(disallow.status).toBe('warning');
    expect(disallow.checks[0].code).toBe('weekend');

    const needsReason = evaluatePolicies({
      policies: [policy({ ruleType: 'weekend', params: { allow: true, requiresReason: true }, severity: 'warning' })],
      departmentId: null,
      items: [item({ expenseDate: '2026-11-21', amount: 100, description: '' })],
    });
    expect(needsReason.status).toBe('warning');
    expect(needsReason.checks[0].code).toBe('weekend_reason');
  });

  it('ignores info-only checks for status', () => {
    const result = evaluatePolicies({
      policies: [policy({ severity: 'info', params: { amount: 3000 } })],
      departmentId: null,
      items: [item({ amount: 5000 })],
    });
    expect(result.status).toBe('pass');
    expect(result.checks[0].severity).toBe('info');
  });
});
