import type {
  ApprovalRisk,
  ApprovalRiskLevel,
  InvoiceVerificationSummary,
  VerificationCheck,
} from '@sse/shared';

type RiskInput = Pick<InvoiceVerificationSummary, 'status'> & {
  checks?: VerificationCheck[];
  invoices?: Array<{ checks?: VerificationCheck[] }>;
};

const BLOCKING_KEYS = new Set(['duplicate']);
const NON_BLOCKING_ERROR_KEYS = new Set(['report_total']);

function failedChecks(input: RiskInput): VerificationCheck[] {
  const all: VerificationCheck[] = [...(input.checks ?? [])];
  for (const invoice of input.invoices ?? []) {
    all.push(...(invoice.checks ?? []));
  }
  return all.filter((check) => check.ok === false && check.severity !== 'info');
}

export function deriveApprovalRisk(summary: RiskInput): ApprovalRisk {
  const checks = failedChecks(summary);

  const blocking = checks.filter(
    (check) =>
      BLOCKING_KEYS.has(check.key) ||
      (check.severity === 'error' && !NON_BLOCKING_ERROR_KEYS.has(check.key)),
  );
  if (blocking.length > 0) {
    return {
      risk: 'blocked',
      reasons: blocking.map((check) => ({
        code: check.key,
        label: check.label,
        severity: 'error',
        checkKey: check.key,
      })),
    };
  }

  if (summary.status === 'unverified' || summary.status === 'error') {
    return {
      risk: 'unverified',
      reasons: [{ code: 'ocr_unrecognized', label: '发票未识别', severity: 'info' }],
    };
  }

  if (summary.status === 'warning' || checks.length > 0) {
    return {
      risk: 'warning',
      reasons: checks.map((check) => ({
        code: check.key,
        label: check.label,
        severity: 'warning',
        checkKey: check.key,
      })),
    };
  }

  const risk: ApprovalRiskLevel = 'pass';
  return { risk, reasons: [] };
}
