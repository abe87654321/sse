import type {
  ExpensePolicy,
  PolicyCheck,
  PolicyCheckStatus,
  PolicyRuleType,
  PolicyScope,
  PolicyVersionRef,
} from '@sse/shared';

export type PolicyItem = {
  id?: string;
  categoryId: string;
  amount: number;
  expenseDate?: string;
  description?: string;
  hasInvoice?: boolean;
};

export type EvaluatePoliciesInput = {
  policies: ExpensePolicy[];
  departmentId?: string | null;
  items: PolicyItem[];
};

export type PolicyEvaluation = {
  status: PolicyCheckStatus;
  checks: PolicyCheck[];
  policyVersions: PolicyVersionRef[];
};

const SPECIFICITY: Record<PolicyScope, number> = {
  global: 1,
  department: 2,
  category: 3,
};

function isApplicable(policy: ExpensePolicy, input: EvaluatePoliciesInput): boolean {
  if (policy.scope === 'global') return true;
  if (policy.scope === 'department') {
    return !!input.departmentId && policy.scopeId === input.departmentId;
  }
  if (policy.scope === 'category') {
    return input.items.some((item) => item.categoryId === policy.scopeId);
  }
  return false;
}

function selectRules(
  policies: ExpensePolicy[],
  input: EvaluatePoliciesInput,
): ExpensePolicy[] {
  const best = new Map<PolicyRuleType, ExpensePolicy>();
  for (const policy of policies) {
    if (!policy.isActive) continue;
    if (!isApplicable(policy, input)) continue;
    const current = best.get(policy.ruleType);
    if (!current) {
      best.set(policy.ruleType, policy);
      continue;
    }
    const candidateRank = SPECIFICITY[policy.scope];
    const currentRank = SPECIFICITY[current.scope];
    if (
      candidateRank > currentRank ||
      (candidateRank === currentRank && policy.version > current.version)
    ) {
      best.set(policy.ruleType, policy);
    }
  }
  return [...best.values()];
}

function money(value: number): string {
  return `¥${value.toFixed(2)}`;
}

function makeCheck(
  policy: ExpensePolicy,
  code: string,
  message: string,
  extra: Partial<PolicyCheck> = {},
): PolicyCheck {
  return {
    code,
    label: policy.name,
    severity: policy.severity,
    message,
    policyId: policy.id,
    policyVersion: policy.version,
    ...extra,
  };
}

function isWeekend(date?: string): boolean {
  if (!date) return false;
  const parsed = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  const day = parsed.getUTCDay();
  return day === 0 || day === 6;
}

function evaluateRule(policy: ExpensePolicy, items: PolicyItem[]): PolicyCheck[] {
  const checks: PolicyCheck[] = [];
  const params = policy.params ?? {};

  switch (policy.ruleType) {
    case 'single_limit': {
      const limit = Number(params.amount);
      if (!Number.isFinite(limit)) break;
      for (const item of items) {
        if (item.amount > limit) {
          checks.push(
            makeCheck(policy, 'single_limit', `单笔金额 ${money(item.amount)} 超过上限 ${money(limit)}`, {
              expected: limit,
              actual: item.amount,
            }),
          );
        }
      }
      break;
    }
    case 'category_cap': {
      const categoryId = (params.categoryId as string) ?? policy.scopeId ?? undefined;
      const perItemLimit = Number(params.perItemLimit);
      if (!categoryId || !Number.isFinite(perItemLimit)) break;
      for (const item of items) {
        if (item.categoryId === categoryId && item.amount > perItemLimit) {
          checks.push(
            makeCheck(policy, 'category_cap', `该类费用单笔 ${money(item.amount)} 超过上限 ${money(perItemLimit)}`, {
              expected: perItemLimit,
              actual: item.amount,
            }),
          );
        }
      }
      break;
    }
    case 'receipt_required': {
      const threshold = Number(params.amountThreshold);
      if (!Number.isFinite(threshold)) break;
      for (const item of items) {
        if (item.amount > threshold && !item.hasInvoice) {
          checks.push(
            makeCheck(policy, 'receipt_required', `金额 ${money(item.amount)} 超过 ${money(threshold)} 时需附发票`, {
              expected: threshold,
              actual: item.amount,
            }),
          );
        }
      }
      break;
    }
    case 'per_diem': {
      const dailyLimit = Number(params.dailyLimit);
      if (!Number.isFinite(dailyLimit)) break;
      for (const item of items) {
        if (item.amount > dailyLimit) {
          checks.push(
            makeCheck(policy, 'per_diem', `金额 ${money(item.amount)} 超过每日上限 ${money(dailyLimit)}`, {
              expected: dailyLimit,
              actual: item.amount,
            }),
          );
        }
      }
      break;
    }
    case 'weekend': {
      const allow = params.allow === true;
      const requiresReason = params.requiresReason === true;
      for (const item of items) {
        if (!isWeekend(item.expenseDate)) continue;
        if (!allow) {
          checks.push(makeCheck(policy, 'weekend', '周末/节假日消费不被允许', { actual: item.expenseDate }));
        } else if (requiresReason && !(item.description || '').trim()) {
          checks.push(makeCheck(policy, 'weekend_reason', '周末/节假日消费需填写说明', { actual: item.expenseDate }));
        }
      }
      break;
    }
    default:
      break;
  }

  return checks;
}

export function evaluatePolicies(input: EvaluatePoliciesInput): PolicyEvaluation {
  const rules = selectRules(input.policies, input);
  const checks = rules.flatMap((rule) => evaluateRule(rule, input.items));

  const status: PolicyCheckStatus = checks.some((check) => check.severity === 'blocking')
    ? 'blocked'
    : checks.some((check) => check.severity === 'warning')
      ? 'warning'
      : 'pass';

  return {
    status,
    checks,
    policyVersions: rules.map((rule) => ({ policyId: rule.id, version: rule.version })),
  };
}
