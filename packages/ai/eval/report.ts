import type { EvalReport, FieldAccuracy } from './types';

export const THRESHOLDS: Record<string, number> = {
  amount: 0.95,
  date: 0.95,
  categoryTop3: 0.9,
  invoiceNo: 0.95,
};

const TEXT_REQUIRED = ['amount', 'date', 'categoryTop3'];
const INVOICE_REQUIRED = ['amount', 'date', 'invoiceNo'];

function requiredFor(mode: 'text' | 'invoice'): string[] {
  return mode === 'text' ? TEXT_REQUIRED : INVOICE_REQUIRED;
}

export function evaluateGate(
  mode: 'text' | 'invoice',
  metrics: Record<string, FieldAccuracy>,
): { passed: boolean; failures: string[] } {
  const failures: string[] = [];
  for (const key of requiredFor(mode)) {
    const threshold = THRESHOLDS[key];
    const accuracy = metrics[key]?.accuracy ?? 0;
    if (accuracy < threshold) failures.push(`${key} < ${threshold}`);
  }
  return { passed: failures.length === 0, failures };
}

export function buildReport(input: {
  mode: 'text' | 'invoice';
  datasetVersion: string;
  generatedAt: string;
  caseCount: number;
  latencyMs: { avg: number; p95: number };
  metrics: Record<string, FieldAccuracy>;
  failures: EvalReport['failures'];
}): EvalReport {
  const gate = evaluateGate(input.mode, input.metrics);
  return {
    ...input,
    thresholds: THRESHOLDS,
    passed: gate.passed,
  };
}

function percent(accuracy: number): string {
  return `${(accuracy * 100).toFixed(1)}%`;
}

function escapeCell(value: unknown): string {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/`/g, '\\`')
    .replace(/\r?\n/g, ' ');
}

export function formatMarkdown(report: EvalReport): string {
  const rows = Object.entries(report.metrics)
    .map(
      ([name, metric]) =>
        `| ${escapeCell(name)} | ${metric.correct}/${metric.total} | ${percent(metric.accuracy)} |`,
    )
    .join('\n');

  const failureRows =
    report.failures.length === 0
      ? '_None_'
      : report.failures
          .map(
            (failure) =>
              `| ${escapeCell(failure.caseId)} | ${escapeCell(failure.fields.join(', '))} |`,
          )
          .join('\n');

  return `# AI Evaluation Report (${report.mode})

- Dataset version: \`${report.datasetVersion}\`
- Generated at: ${report.generatedAt}
- Cases: ${report.caseCount}
- Latency: avg ${report.latencyMs.avg} ms / p95 ${report.latencyMs.p95} ms
- Gate: **${report.passed ? 'PASS' : 'FAIL'}**

## Metrics

| Field | Correct | Accuracy |
|---|---|---|
${rows}

### Thresholds

| Field | Required |
|---|---|
${Object.entries(report.thresholds)
  .map(([field, threshold]) => `| ${field} | ${percent(threshold)} |`)
  .join('\n')}

## Failures

| Case | Failed fields |
|---|---|
${failureRows}
`;
}
