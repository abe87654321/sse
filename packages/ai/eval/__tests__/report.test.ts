import { buildReport, evaluateGate, formatMarkdown } from '../report';

const base = {
  mode: 'text' as const,
  datasetVersion: 'sample-v1',
  generatedAt: '2026-11-30T10:00:00.000Z',
  caseCount: 1,
  latencyMs: { avg: 800, p95: 900 },
  metrics: {
    amount: { correct: 1, total: 1, accuracy: 1 },
    date: { correct: 1, total: 1, accuracy: 1 },
    categoryTop3: { correct: 1, total: 1, accuracy: 1 },
    categoryTop1: { correct: 0, total: 1, accuracy: 0 },
  },
  failures: [],
};

describe('evaluateGate', () => {
  it('passes when the required text metrics meet their thresholds', () => {
    expect(evaluateGate('text', base.metrics)).toEqual({ passed: true, failures: [] });
  });

  it('fails when category top-3 is below 90 percent', () => {
    const result = evaluateGate('text', {
      ...base.metrics,
      categoryTop3: { correct: 8, total: 10, accuracy: 0.8 },
    });
    expect(result.passed).toBe(false);
    expect(result.failures).toEqual(['categoryTop3 < 0.9']);
  });

  it('requires invoice number for invoice mode', () => {
    const result = evaluateGate('invoice', {
      invoiceNo: { correct: 9, total: 10, accuracy: 0.9 },
      amount: { correct: 10, total: 10, accuracy: 1 },
      date: { correct: 10, total: 10, accuracy: 1 },
    });
    expect(result.passed).toBe(false);
    expect(result.failures).toContain('invoiceNo < 0.95');
  });
});

describe('buildReport', () => {
  it('merges metrics and gate results', () => {
    const report = buildReport({ ...base });
    expect(report.passed).toBe(true);
    expect(report.thresholds).toEqual({
      amount: 0.95,
      date: 0.95,
      categoryTop3: 0.9,
      invoiceNo: 0.95,
    });
  });
});

describe('formatMarkdown', () => {
  it('renders a table with accuracy percentages and a pass badge', () => {
    const markdown = formatMarkdown(buildReport({ ...base }));
    expect(markdown).toContain('| amount | 1/1 | 100.0% |');
    expect(markdown).toContain('PASS');
  });

  it('escapes markdown table cells in failures', () => {
    const markdown = formatMarkdown(
      buildReport({ ...base, failures: [{ caseId: 'a|b', fields: ['amount'] }] }),
    );
    expect(markdown).toContain('a\\|b');
  });
});
