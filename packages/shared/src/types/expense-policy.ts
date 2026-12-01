export type PolicyScope = 'global' | 'department' | 'category';

export type PolicyRuleType =
  | 'per_diem'
  | 'category_cap'
  | 'receipt_required'
  | 'single_limit'
  | 'weekend';

export type PolicySeverity = 'info' | 'warning' | 'blocking';

export type PolicyCheckStatus = 'pass' | 'warning' | 'blocked';

export type ExpensePolicy = {
  id: string;
  name: string;
  scope: PolicyScope;
  scopeId?: string | null;
  ruleType: PolicyRuleType;
  params: Record<string, unknown>;
  severity: PolicySeverity;
  version: number;
  effectiveFrom: string;
  effectiveTo?: string | null;
  isActive: boolean;
};

export type PolicyCheck = {
  code: string;
  label: string;
  severity: PolicySeverity;
  message: string;
  expected?: string | number;
  actual?: string | number;
  policyId?: string;
  policyVersion?: number;
};

export type PolicyVersionRef = {
  policyId: string;
  version: number;
};

export type PolicyCheckResult = {
  status: PolicyCheckStatus;
  checks: PolicyCheck[];
  policyVersions: PolicyVersionRef[];
  degraded?: boolean;
};
