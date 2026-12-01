# Stage B3: Evaluation Baseline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a reproducible `packages/ai/eval` harness that scores text and invoice extraction against a fixed dataset and emits a field-level accuracy report, enforcing the Stage B→D gate: amount/date ≥ 95%, category Top-3 ≥ 90%, invoice number ≥ 95%.

**Architecture:** Pure scoring/report modules are unit-tested with fixtures and never call a model. A separate CLI runner performs the model calls, reads JSONL datasets, and writes JSON + Markdown reports. Real invoices/text stay out of git; only synthetic samples and manifests are committed.

**Tech Stack:** TypeScript, Node fs, Jest + ts-jest, ts-node, existing `@sse/ai` providers (`LocalProvider`, `MinerUProvider`, `PaddleProvider`, `VisionOCRProvider`, `InvoiceOCREngine`) and `parseFillOutput`.

**Prerequisite:** `2026-11-30-stage-b1-capture.md` (uses `parseFillOutput` and dynamic prompts). This plan can be developed in parallel with B1 as long as the parser module exists.

---

## File Structure

- Create: `packages/ai/eval/types.ts`
- Create: `packages/ai/eval/scoring.ts`
- Create: `packages/ai/eval/report.ts`
- Create: `packages/ai/eval/datasets/text.sample.jsonl`
- Create: `packages/ai/eval/datasets/invoices.example.jsonl`
- Create: `packages/ai/eval/datasets/categories.sample.json`
- Create: `packages/ai/eval/predictors.ts`
- Create: `packages/ai/eval/run.ts`
- Create: `packages/ai/eval/README.md`
- Create: `packages/ai/jest.eval.config.js`
- Create: `packages/ai/eval/tsconfig.json`
- Test: `packages/ai/eval/__tests__/scoring.test.ts`
- Test: `packages/ai/eval/__tests__/report.test.ts`
- Modify: `packages/ai/package.json` (scripts + `ts-node`)
- Modify: `.gitignore`

---

### Task 1: Eval types and test wiring

**Files:**
- Create: `packages/ai/eval/types.ts`
- Create: `packages/ai/jest.eval.config.js`
- Create: `packages/ai/eval/tsconfig.json`
- Modify: `packages/ai/package.json`

- [ ] **Step 1: Create the types**

Create `packages/ai/eval/types.ts`:

```typescript
export interface ExpectedTextItem {
  category: string;
  acceptableCategories?: string[];
  amount: number;
  date: string;
  descriptionContains?: string;
}

export interface TextEvalCase {
  id: string;
  input: string;
  expected: ExpectedTextItem[];
}

export interface ExpectedInvoice {
  invoiceNo?: string;
  invoiceCode?: string;
  buyerTaxId?: string;
  totalAmount?: number;
  invoiceDate?: string;
  sellerName?: string;
}

export interface InvoiceEvalCase {
  id: string;
  file: string;
  expected: ExpectedInvoice;
}

export interface DuplicatePair {
  a: string;
  b: string;
}

export interface FieldAccuracy {
  correct: number;
  total: number;
  accuracy: number;
}

export interface TextCaseScore {
  caseId: string;
  amount: boolean;
  date: boolean;
  categoryTop1: boolean;
  categoryTop3: boolean;
  countMatched: boolean;
}

export interface InvoiceCaseScore {
  caseId: string;
  invoiceNo: boolean;
  invoiceCode: boolean;
  buyerTaxId: boolean;
  amount: boolean;
  date: boolean;
  sellerName: boolean;
}

export interface EvalFailure {
  caseId: string;
  fields: string[];
}

export interface EvalReport {
  mode: 'text' | 'invoice';
  datasetVersion: string;
  generatedAt: string;
  caseCount: number;
  latencyMs: { avg: number; p95: number };
  metrics: Record<string, FieldAccuracy>;
  failures: EvalFailure[];
  thresholds: Record<string, number>;
  passed: boolean;
}

export interface Prediction {
  latencyMs: number;
  value: unknown;
  error?: string;
}

export interface ImageAnalysisItem {
  categoryName: string;
  amount: number;
  expenseDate: string;
  description: string;
}
```

- [ ] **Step 2: Add eval-only Jest and TypeScript config**

Jest currently only discovers tests under `src/`, so add a dedicated config.

Create `packages/ai/jest.eval.config.js`:

```javascript
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/eval'],
  testMatch: ['**/__tests__/**/*.test.ts'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/eval/tsconfig.json' }],
  },
};
```

Create `packages/ai/eval/tsconfig.json`:

```json
{
  "extends": "../../../tsconfig.base.json",
  "compilerOptions": {
    "module": "commonjs",
    "noEmit": true,
    "rootDir": ".."
  },
  "include": ["./**/*.ts", "../src/**/*.ts"]
}
```

In `packages/ai/package.json`, add to `scripts`:

```json
    "test:eval": "jest --config jest.eval.config.js",
    "typecheck:eval": "tsc --noEmit -p eval/tsconfig.json"
```

- [ ] **Step 3: Commit**

```bash
git add packages/ai/eval/types.ts packages/ai/jest.eval.config.js packages/ai/eval/tsconfig.json packages/ai/package.json
git commit -m "feat(eval): add evaluation types and test wiring"
```

---

### Task 2: Scoring functions

**Files:**
- Create: `packages/ai/eval/scoring.ts`
- Test: `packages/ai/eval/__tests__/scoring.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/ai/eval/__tests__/scoring.test.ts`:

```typescript
import {
  normalizeInvoiceKey,
  percentile,
  scoreDuplicateRecall,
  scoreInvoiceCase,
  scoreTextCase,
  summarize,
} from '../scoring';

describe('scoreTextCase', () => {
  it('scores amount within one cent, exact date, and category top-1/top-3', () => {
    const score = scoreTextCase(
      {
        id: 't1',
        input: '打车 85',
        expected: [
          {
            category: '交通',
            acceptableCategories: ['交通', '差旅'],
            amount: 85,
            date: '2026-11-29',
          },
        ],
      },
      [
        {
          categoryName: '交通',
          amount: 85.009,
          expenseDate: '2026-11-29',
          description: '打车',
        },
      ],
    );

    expect(score).toEqual({
      caseId: 't1',
      amount: true,
      date: true,
      categoryTop1: true,
      categoryTop3: true,
      countMatched: true,
    });
  });

  it('marks missing or extra items as count mismatch', () => {
    const score = scoreTextCase(
      {
        id: 't2',
        input: 'two items',
        expected: [
          { category: '交通', amount: 10, date: '2026-11-29' },
          { category: '住宿', amount: 20, date: '2026-11-29' },
        ],
      },
      [{ categoryName: '交通', amount: 10, expenseDate: '2026-11-29', description: '' }],
    );

    expect(score.countMatched).toBe(false);
    expect(score.amount).toBe(false);
    expect(score.date).toBe(false);
    expect(score.categoryTop3).toBe(false);
  });

  it('accepts a category from acceptableCategories for top-3 but not top-1', () => {
    const score = scoreTextCase(
      {
        id: 't3',
        input: 'x',
        expected: [
          {
            category: '交通',
            acceptableCategories: ['交通', '差旅'],
            amount: 10,
            date: '2026-11-29',
          },
        ],
      },
      [{ categoryName: '差旅', amount: 10, expenseDate: '2026-11-29', description: '' }],
    );
    expect(score.categoryTop1).toBe(false);
    expect(score.categoryTop3).toBe(true);
  });
});

describe('scoreInvoiceCase', () => {
  it('normalizes invoice numbers and tolerates amount rounding', () => {
    const score = scoreInvoiceCase(
      {
        id: 'i1',
        file: 'a.pdf',
        expected: {
          invoiceNo: '1234 5678',
          invoiceCode: '033001900111',
          buyerTaxId: '91330100ma2xxxxx1a',
          totalAmount: 600,
          invoiceDate: '2026-11-20',
          sellerName: '某公司',
        },
      },
      {
        invoiceNo: '12345678',
        invoiceCode: '033001900111',
        buyerTaxId: '91330100MA2XXXXX1A',
        totalAmount: 600.004,
        invoiceDate: '2026-11-20',
        sellerName: '某公司',
        status: 'verified',
      },
    );

    expect(score).toEqual({
      caseId: 'i1',
      invoiceNo: true,
      invoiceCode: true,
      buyerTaxId: true,
      amount: true,
      date: true,
      sellerName: true,
    });
  });

  it('normalizes the duplicate key as code + number, falling back to number', () => {
    expect(normalizeInvoiceKey({ invoiceCode: 'A1', invoiceNo: 'B2' })).toBe('A1B2');
    expect(normalizeInvoiceKey({ invoiceNo: 'B2' })).toBe('B2');
    expect(normalizeInvoiceKey({})).toBe('');
  });

  it('scores duplicate-pair recall by normalized key equality', () => {
    const recall = scoreDuplicateRecall(
      [{ a: 'i1', b: 'i2' }],
      new Map([
        ['i1', { invoiceCode: 'A1', invoiceNo: 'B2' }],
        ['i2', { invoiceCode: 'A1', invoiceNo: 'B2' }],
      ]),
    );
    expect(recall).toEqual({ correct: 1, total: 1, accuracy: 1 });
  });
});

describe('summarize', () => {
  it('computes accuracy and handles a zero denominator', () => {
    expect(summarize(3, 4).accuracy).toBe(0.75);
    expect(summarize(0, 0)).toEqual({ correct: 0, total: 0, accuracy: 0 });
  });

  it('p95 latency for a small sample', () => {
    expect(percentile([10, 20, 30, 40], 95)).toBe(40);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/ai test:eval -- scoring.test.ts
```
Expected: FAIL with missing module.

- [ ] **Step 3: Implement scoring**

Create `packages/ai/eval/scoring.ts`:

```typescript
import type { OcrResult } from '@sse/shared';
import type {
  DuplicatePair,
  FieldAccuracy,
  ImageAnalysisItem,
  InvoiceCaseScore,
  InvoiceEvalCase,
  TextCaseScore,
  TextEvalCase,
} from './types';

const AMOUNT_TOLERANCE = 0.01;

export function summarize(correct: number, total: number): FieldAccuracy {
  return {
    correct,
    total,
    accuracy: total === 0 ? 0 : correct / total,
  };
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

function amountMatches(expected: number, actual: number | undefined): boolean {
  return typeof actual === 'number' && Math.abs(actual - expected) <= AMOUNT_TOLERANCE;
}

export function scoreTextCase(
  testCase: TextEvalCase,
  predicted: ImageAnalysisItem[],
): TextCaseScore {
  const expected = testCase.expected;
  const countMatched = predicted.length === expected.length;

  let amount = countMatched;
  let date = countMatched;
  let categoryTop1 = countMatched;
  let categoryTop3 = countMatched;

  for (let index = 0; index < expected.length; index += 1) {
    const want = expected[index];
    const got = predicted[index];
    if (!got) {
      amount = date = categoryTop1 = categoryTop3 = false;
      continue;
    }
    if (!amountMatches(want.amount, got.amount)) amount = false;
    if (got.expenseDate !== want.date) date = false;
    if (got.categoryName !== want.category) categoryTop1 = false;
    const acceptable = want.acceptableCategories ?? [want.category];
    if (!acceptable.includes(got.categoryName)) categoryTop3 = false;
  }

  return {
    caseId: testCase.id,
    amount,
    date,
    categoryTop1,
    categoryTop3,
    countMatched,
  };
}

export function normalizeInvoiceKey(input: {
  invoiceCode?: string | null;
  invoiceNo?: string | null;
}): string {
  const normalize = (value?: string | null) =>
    String(value ?? '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  const code = normalize(input.invoiceCode);
  const number = normalize(input.invoiceNo);
  if (!number) return '';
  return `${code}${number}`;
}

function normalizedEquals(expected?: string, actual?: string): boolean {
  if (!expected) return true;
  const normalize = (value?: string) =>
    String(value ?? '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  return normalize(expected) === normalize(actual);
}

export function scoreInvoiceCase(
  testCase: InvoiceEvalCase,
  ocr: OcrResult,
): InvoiceCaseScore {
  const expected = testCase.expected;
  return {
    caseId: testCase.id,
    invoiceNo: normalizedEquals(expected.invoiceNo, ocr.invoiceNo),
    invoiceCode: normalizedEquals(expected.invoiceCode, ocr.invoiceCode),
    buyerTaxId: normalizedEquals(expected.buyerTaxId, ocr.buyerTaxId),
    amount:
      expected.totalAmount === undefined ||
      amountMatches(expected.totalAmount, ocr.totalAmount),
    date: !expected.invoiceDate || expected.invoiceDate === ocr.invoiceDate,
    sellerName: !expected.sellerName || expected.sellerName === ocr.sellerName,
  };
}

export function scoreDuplicateRecall(
  pairs: DuplicatePair[],
  predictions: ReadonlyMap<string, { invoiceCode?: string; invoiceNo?: string }>,
): FieldAccuracy {
  let correct = 0;
  for (const pair of pairs) {
    const a = predictions.get(pair.a);
    const b = predictions.get(pair.b);
    if (!a || !b) continue;
    const keyA = normalizeInvoiceKey(a);
    const keyB = normalizeInvoiceKey(b);
    if (keyA && keyA === keyB) correct += 1;
  }
  return summarize(correct, pairs.length);
}

export function aggregateTextScores(scores: TextCaseScore[]): Record<string, FieldAccuracy> {
  return {
    amount: summarize(scores.filter((score) => score.amount).length, scores.length),
    date: summarize(scores.filter((score) => score.date).length, scores.length),
    categoryTop1: summarize(scores.filter((score) => score.categoryTop1).length, scores.length),
    categoryTop3: summarize(scores.filter((score) => score.categoryTop3).length, scores.length),
    itemCount: summarize(scores.filter((score) => score.countMatched).length, scores.length),
  };
}

export function aggregateInvoiceScores(
  scores: InvoiceCaseScore[],
): Record<string, FieldAccuracy> {
  return {
    invoiceNo: summarize(scores.filter((score) => score.invoiceNo).length, scores.length),
    invoiceCode: summarize(scores.filter((score) => score.invoiceCode).length, scores.length),
    buyerTaxId: summarize(scores.filter((score) => score.buyerTaxId).length, scores.length),
    amount: summarize(scores.filter((score) => score.amount).length, scores.length),
    date: summarize(scores.filter((score) => score.date).length, scores.length),
    sellerName: summarize(scores.filter((score) => score.sellerName).length, scores.length),
  };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/ai test:eval -- scoring.test.ts
```
Expected: PASS — 9 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/ai/eval/scoring.ts packages/ai/eval/__tests__/scoring.test.ts
git commit -m "feat(eval): add field-level scoring"
```

---

### Task 3: Report builder and gate

**Files:**
- Create: `packages/ai/eval/report.ts`
- Test: `packages/ai/eval/__tests__/report.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/ai/eval/__tests__/report.test.ts`:

```typescript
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
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/ai test:eval -- report.test.ts
```
Expected: FAIL with missing module.

- [ ] **Step 3: Implement the report**

Create `packages/ai/eval/report.ts`:

```typescript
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

export function formatMarkdown(report: EvalReport): string {
  const rows = Object.entries(report.metrics)
    .map(
      ([name, metric]) =>
        `| ${name} | ${metric.correct}/${metric.total} | ${percent(metric.accuracy)} |`,
    )
    .join('\n');

  const failureRows =
    report.failures.length === 0
      ? '_None_'
      : report.failures
          .map((failure) => `| ${failure.caseId} | ${failure.fields.join(', ')} |`)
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/ai test:eval -- report.test.ts
```
Expected: PASS — 4 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/ai/eval/report.ts packages/ai/eval/__tests__/report.test.ts
git commit -m "feat(eval): add report builder and accuracy gate"
```

---

### Task 4: Sample datasets and README

**Files:**
- Create: `packages/ai/eval/datasets/text.sample.jsonl`
- Create: `packages/ai/eval/datasets/invoices.example.jsonl`
- Create: `packages/ai/eval/datasets/categories.sample.json`
- Create: `packages/ai/eval/README.md`
- Modify: `.gitignore`

- [ ] **Step 1: Add the text sample**

Create `packages/ai/eval/datasets/text.sample.jsonl`:

```jsonl
{"id":"t1","input":"11月29日打车去机场85元，酒店两晚600元","expected":[{"category":"交通","acceptableCategories":["交通"],"amount":85,"date":"2026-11-29","descriptionContains":"机场"},{"category":"住宿","acceptableCategories":["住宿"],"amount":600,"date":"2026-11-29","descriptionContains":"酒店"}]}
{"id":"t2","input":"11月28日客户聚餐 320，买了打印纸 45","expected":[{"category":"招待","acceptableCategories":["招待","餐饮"],"amount":320,"date":"2026-11-28"},{"category":"办公用品","acceptableCategories":["办公用品"],"amount":45,"date":"2026-11-28"}]}
{"id":"t3","input":"11月27日地铁 6 元","expected":[{"category":"交通","acceptableCategories":["交通"],"amount":6,"date":"2026-11-27"}]}
{"id":"t4","input":"11月26日宠物寄养 200 元","expected":[{"category":"宠物寄养","acceptableCategories":["宠物寄养","其他"],"amount":200,"date":"2026-11-26"}]}
```

- [ ] **Step 2: Add the invoice manifest example**

Create `packages/ai/eval/datasets/invoices.example.jsonl`:

```jsonl
{"id":"inv-1","file":"fixtures/taxi-001.pdf","expected":{"invoiceNo":"12345678","invoiceCode":"033001900111","buyerTaxId":"91330100MA2XXXXX1A","totalAmount":85,"invoiceDate":"2026-11-29","sellerName":"某出租车公司"}}
{"id":"inv-2","file":"fixtures/vat-001.pdf","expected":{"invoiceNo":"87654321","invoiceCode":"033001900112","buyerTaxId":"91330100MA2XXXXX1A","totalAmount":600,"invoiceDate":"2026-11-20","sellerName":"某酒店"}}
```

> This file is an **example**. Copy it to `invoices.jsonl`, add the real anonymized PDFs under `fixtures/`, and keep both out of git.

- [ ] **Step 3: Add the sample category catalog**

Create `packages/ai/eval/datasets/categories.sample.json`:

```json
[
  { "name": "交通", "aliases": ["打车", "地铁", "公交", "高铁"] },
  { "name": "住宿", "aliases": ["酒店", "宾馆", "民宿"] },
  { "name": "餐饮", "aliases": ["吃饭", "聚餐", "外卖"] },
  { "name": "招待", "aliases": ["客户", "宴请"] },
  { "name": "办公用品", "aliases": ["文具", "打印", "耗材"] },
  { "name": "通讯", "aliases": ["话费", "流量"] },
  { "name": "培训", "aliases": ["课程", "考试"] },
  { "name": "其他", "aliases": ["杂费"] }
]
```

- [ ] **Step 4: Write the README**

Create `packages/ai/eval/README.md`:

```markdown
# AI Evaluation Baseline

Reproducible field-level evaluation for Stage B (Phase 1.5).

## Datasets

- `datasets/text.sample.jsonl` — synthetic, safe to commit.
- `datasets/invoices.example.jsonl` — manifest shape only. Real invoices are **not** committed.
- Real datasets (`datasets/text.jsonl`, `datasets/invoices.jsonl`, `fixtures/`) must live on the operator machine and are gitignored.

Recommended real set for the Stage B gate:

- 200+ spoken-style text cases (multi-item, relative dates, custom categories).
- 100+ anonymized invoices covering VAT special/general, electronic, and taxi receipts.

## Run

Text (OpenAI-compatible endpoint, e.g. Ollama):

```bash
AI_ENDPOINT=http://localhost:11434 AI_MODEL=qwen2.5:7b \
pnpm --filter @sse/ai eval -- \
  --mode text \
  --data eval/datasets/text.sample.jsonl \
  --categories eval/datasets/categories.sample.json \
  --out eval/reports/text-sample.json
```

Invoice (MinerU):

```bash
MINERU_TOKEN=... \
pnpm --filter @sse/ai eval -- \
  --mode invoice \
  --provider mineru \
  --data eval/datasets/invoices.jsonl \
  --fixtures eval/fixtures \
  --out eval/reports/invoices.json
```

Paddle / vision OCR use `--provider paddle` or `--provider vision` plus the same environment variables the API uses (`PADDLE_ENDPOINT`, `AI_VISION_MODEL`, `AI_VISION_ENDPOINT`, `AI_VISION_API_KEY`).

## Gate

`pnpm --filter @sse/ai eval` exits non-zero when:

- amount accuracy < 95%
- date accuracy < 95%
- category Top-3 < 90% (text mode)
- invoice number < 95% (invoice mode)

A failed gate blocks Stage D1 (assistant). Fix prompts/parsing/model before enabling the assistant.
```

- [ ] **Step 5: Ignore real datasets and reports**

Append to `.gitignore`:

```gitignore

# AI evaluation real data and generated reports
packages/ai/eval/datasets/text.jsonl
packages/ai/eval/datasets/invoices.jsonl
packages/ai/eval/fixtures/
packages/ai/eval/reports/
```

- [ ] **Step 6: Commit**

```bash
git add packages/ai/eval/datasets packages/ai/eval/README.md .gitignore
git commit -m "docs(eval): add datasets, manifest, and baseline README"
```

---

### Task 5: Predictors

**Files:**
- Create: `packages/ai/eval/predictors.ts`

- [ ] **Step 1: Create predictor adapters**

Create `packages/ai/eval/predictors.ts`:

```typescript
import {
  InvoiceOCREngine,
  LocalProvider,
  MinerUProvider,
  PaddleProvider,
  VisionOCRProvider,
  buildFillPrompt,
  parseFillOutput,
  type PromptCategory,
} from '../src';
import type { OcrResult } from '@sse/shared';

export type TextPredictor = (
  input: string,
) => Promise<{ items: ReturnType<typeof parseFillOutput>; latencyMs: number }>;
export type InvoicePredictor = (
  buffer: Buffer,
  fileName: string,
) => Promise<{ result: OcrResult; latencyMs: number }>;

function env(name: string, fallback = ''): string {
  return (process.env[name] ?? fallback).trim();
}

export function createTextPredictor(categories: PromptCategory[]): TextPredictor {
  const endpoint = env('AI_ENDPOINT', 'http://localhost:11434');
  const model = env('AI_MODEL', 'llama3.1:8b');
  if (!endpoint || !model) {
    throw new Error('AI_ENDPOINT and AI_MODEL are required for text evaluation');
  }

  const provider = new LocalProvider({
    endpoint,
    modelName: model,
    apiKey: env('AI_API_KEY'),
    timeoutMs: 120000,
  });
  const prompt = buildFillPrompt(categories);

  return async (input: string) => {
    const started = Date.now();
    const raw = await provider.analyzeText(input, prompt);
    const items = parseFillOutput(raw);
    return { items, latencyMs: Date.now() - started };
  };
}

export function createInvoicePredictor(providerName: string): InvoicePredictor {
  let engine: InvoiceOCREngine;

  if (providerName === 'paddle') {
    engine = new InvoiceOCREngine(
      new PaddleProvider({ endpoint: env('PADDLE_ENDPOINT', 'http://localhost:8899') }),
    );
  } else if (providerName === 'vision') {
    const provider = new LocalProvider({
      endpoint: env('AI_VISION_ENDPOINT', env('AI_ENDPOINT', 'http://localhost:11434')),
      modelName: env('AI_VISION_MODEL', 'glm-ocr'),
      apiKey: env('AI_VISION_API_KEY'),
      timeoutMs: 120000,
    });
    engine = new InvoiceOCREngine(new VisionOCRProvider(provider));
  } else {
    const token = env('MINERU_TOKEN');
    if (!token) throw new Error('MINERU_TOKEN is required for mineru evaluation');
    engine = new InvoiceOCREngine(
      new MinerUProvider({
        endpoint: env('MINERU_ENDPOINT', 'https://mineru.net'),
        apiKey: token,
      }),
    );
  }

  return async (buffer: Buffer, fileName: string) => {
    const started = Date.now();
    const result = await engine.parseInvoice(buffer, fileName);
    return { result, latencyMs: Date.now() - started };
  };
}
```

- [ ] **Step 2: Type-check the eval folder**

Run:
```bash
pnpm --filter @sse/ai typecheck:eval
```
Expected: type-check succeeds.

- [ ] **Step 3: Commit**

```bash
git add packages/ai/eval/predictors.ts
git commit -m "feat(eval): add text and invoice predictors"
```

---

### Task 6: CLI runner

**Files:**
- Create: `packages/ai/eval/run.ts`
- Modify: `packages/ai/package.json`

- [ ] **Step 1: Write the runner**

Create `packages/ai/eval/run.ts`:

```typescript
import { createHash } from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, isAbsolute, join, resolve } from 'path';
import type { OcrResult } from '@sse/shared';
import type { PromptCategory } from '../src';
import {
  aggregateInvoiceScores,
  aggregateTextScores,
  percentile,
  scoreDuplicateRecall,
  scoreInvoiceCase,
  scoreTextCase,
} from './scoring';
import { buildReport, formatMarkdown } from './report';
import { createInvoicePredictor, createTextPredictor } from './predictors';
import type {
  DuplicatePair,
  EvalFailure,
  InvoiceCaseScore,
  InvoiceEvalCase,
  TextCaseScore,
  TextEvalCase,
} from './types';

interface Args {
  mode: 'text' | 'invoice';
  data: string;
  out?: string;
  categories?: string;
  fixtures?: string;
  provider: string;
  datasetVersion: string;
}

function parseArgs(argv: string[]): Args {
  const get = (name: string): string | undefined => {
    const index = argv.indexOf(`--${name}`);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const mode = get('mode') === 'invoice' ? 'invoice' : 'text';
  const data = get('data');
  if (!data) throw new Error('--data <file.jsonl> is required');
  return {
    mode,
    data,
    out: get('out'),
    categories: get('categories'),
    fixtures: get('fixtures'),
    provider: get('provider') || 'mineru',
    datasetVersion:
      get('dataset-version') ||
      `${mode}-${createHash('sha1').update(readFileSync(data)).digest('hex').slice(0, 8)}`,
  };
}

function readJsonl<T>(file: string): T[] {
  return readFileSync(file, 'utf-8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);
}

function loadCategories(file?: string): PromptCategory[] {
  if (!file) {
    return [
      { name: '交通', aliases: ['打车', '地铁', '公交', '高铁'] },
      { name: '住宿', aliases: ['酒店', '宾馆', '民宿'] },
      { name: '餐饮', aliases: ['吃饭', '聚餐', '外卖'] },
      { name: '招待', aliases: ['客户', '宴请'] },
      { name: '办公用品', aliases: ['文具', '打印', '耗材'] },
      { name: '通讯', aliases: ['话费', '流量'] },
      { name: '培训', aliases: ['课程', '考试'] },
      { name: '其他', aliases: ['杂费'] },
    ];
  }
  return JSON.parse(readFileSync(file, 'utf-8')) as PromptCategory[];
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

async function runText(args: Args, categories: PromptCategory[]) {
  const cases = readJsonl<TextEvalCase>(args.data);
  const predict = createTextPredictor(categories);
  const scores: TextCaseScore[] = [];
  const failures: EvalFailure[] = [];
  const latencies: number[] = [];

  for (const testCase of cases) {
    try {
      const prediction = await predict(testCase.input);
      latencies.push(prediction.latencyMs);
      const score = scoreTextCase(testCase, prediction.items);
      scores.push(score);
      const failedFields = (['amount', 'date', 'categoryTop1', 'categoryTop3'] as const)
        .filter((field) => !score[field]);
      if (failedFields.length > 0) failures.push({ caseId: score.caseId, fields: failedFields });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push({ caseId: testCase.id, fields: [`error: ${message}`] });
      scores.push({
        caseId: testCase.id,
        amount: false,
        date: false,
        categoryTop1: false,
        categoryTop3: false,
        countMatched: false,
      });
    }
  }

  return buildReport({
    mode: 'text',
    datasetVersion: args.datasetVersion,
    generatedAt: new Date().toISOString(),
    caseCount: cases.length,
    latencyMs: { avg: average(latencies), p95: percentile(latencies, 95) },
    metrics: aggregateTextScores(scores),
    failures,
  });
}

async function runInvoice(args: Args) {
  const cases = readJsonl<InvoiceEvalCase>(args.data);
  const predict = createInvoicePredictor(args.provider);
  const scores: InvoiceCaseScore[] = [];
  const failures: EvalFailure[] = [];
  const latencies: number[] = [];
  const predictions = new Map<string, OcrResult>();
  const fixturesRoot = args.fixtures ? resolve(args.fixtures) : dirname(resolve(args.data));

  for (const testCase of cases) {
    try {
      const filePath = isAbsolute(testCase.file)
        ? testCase.file
        : join(fixturesRoot, testCase.file);
      if (!existsSync(filePath)) throw new Error(`fixture not found: ${filePath}`);
      const prediction = await predict(readFileSync(filePath), testCase.file);
      latencies.push(prediction.latencyMs);
      predictions.set(testCase.id, prediction.result);
      const score = scoreInvoiceCase(testCase, prediction.result);
      scores.push(score);
      const failedFields = (
        ['invoiceNo', 'invoiceCode', 'buyerTaxId', 'amount', 'date', 'sellerName'] as const
      ).filter((field) => !score[field]);
      if (failedFields.length > 0) failures.push({ caseId: score.caseId, fields: failedFields });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push({ caseId: testCase.id, fields: [`error: ${message}`] });
      scores.push({
        caseId: testCase.id,
        invoiceNo: false,
        invoiceCode: false,
        buyerTaxId: false,
        amount: false,
        date: false,
        sellerName: false,
      });
    }
  }

  const report = buildReport({
    mode: 'invoice',
    datasetVersion: args.datasetVersion,
    generatedAt: new Date().toISOString(),
    caseCount: cases.length,
    latencyMs: { avg: average(latencies), p95: percentile(latencies, 95) },
    metrics: aggregateInvoiceScores(scores),
    failures,
  });

  return { report, predictions };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const categories = loadCategories(args.categories);

  let report;
  let duplicateRecall: { correct: number; total: number; accuracy: number } | undefined;

  if (args.mode === 'text') {
    report = await runText(args, categories);
  } else {
    const { report: invoiceReport, predictions } = await runInvoice(args);
    report = invoiceReport;

    const duplicateFile = join(dirname(resolve(args.data)), 'duplicates.jsonl');
    if (existsSync(duplicateFile)) {
      const pairs = readJsonl<DuplicatePair>(duplicateFile);
      duplicateRecall = scoreDuplicateRecall(pairs, predictions);
      report.metrics.duplicateRecall = duplicateRecall;
    }
  }

  if (args.out) {
    mkdirSync(dirname(resolve(args.out)), { recursive: true });
    writeFileSync(resolve(args.out), JSON.stringify(report, null, 2), 'utf-8');
    const markdownPath = resolve(args.out).replace(/\.json$/i, '.md');
    writeFileSync(markdownPath, formatMarkdown(report), 'utf-8');
    console.log(`Wrote ${args.out} and ${markdownPath}`);
  }

  console.log(
    `[eval:${report.mode}] cases=${report.caseCount} passed=${report.passed} ` +
      Object.entries(report.metrics)
        .map(([key, value]) => `${key}=${(value.accuracy * 100).toFixed(1)}%`)
        .join(' '),
  );
  if (duplicateRecall) {
    console.log(`duplicateRecall=${(duplicateRecall.accuracy * 100).toFixed(1)}%`);
  }

  process.exit(report.passed ? 0 : 1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
```

- [ ] **Step 2: Add the eval script and dev dependency**

In `packages/ai/package.json`, add to `scripts`:

```json
    "eval": "ts-node --transpile-only -P eval/tsconfig.json eval/run.ts"
```

Add to `devDependencies`:

```json
    "ts-node": "^10.9"
```

- [ ] **Step 3: Install and type-check**

Run:
```bash
pnpm install
pnpm --filter @sse/ai build
pnpm --filter @sse/ai typecheck:eval
```
Expected: install succeeds; build and eval type-check succeed.

Then smoke-test the CLI on the sample dataset:
```bash
pnpm --filter @sse/ai eval -- --mode text --data packages/ai/eval/datasets/text.sample.jsonl --categories packages/ai/eval/datasets/categories.sample.json
```
Expected: either a PASS/FAIL summary (if a model is reachable) or a clear connection error — never a TypeScript syntax error.

- [ ] **Step 4: Commit**

```bash
git add packages/ai/eval/run.ts packages/ai/package.json pnpm-lock.yaml
git commit -m "feat(eval): add reproducible evaluation CLI"
```

---

### Task 7: Baseline report template

**Files:**
- Create: `docs/testing/stage-b3-eval-baseline.tdd.md`

- [ ] **Step 1: Write the evidence template**

Create `docs/testing/stage-b3-eval-baseline.tdd.md`:

```markdown
# Stage B3 — Evaluation Baseline (TDD Evidence)

> Source plan: `docs/superpowers/plans/2026-11-30-stage-b3-eval-baseline.md`
> Gate: amount/date ≥ 95%, category Top-3 ≥ 90%, invoice number ≥ 95%.

## Unit tests

| Task | Command | Result |
|---|---|---|
| Scoring | `pnpm --filter @sse/ai test:eval -- scoring.test.ts` | TODO |
| Report / gate | `pnpm --filter @sse/ai test:eval -- report.test.ts` | TODO |

## Baseline run

- Dataset version:
- Date / model / endpoint:
- Text cases:
- Invoice cases:

| Field | Correct | Accuracy | Threshold | Pass |
|---|---|---|---|---|
| amount | | | 95% | |
| date | | | 95% | |
| category Top-1 | | | — | |
| category Top-3 | | | 90% | |
| invoice number | | | 95% | |
| invoice code | | | — | |
| buyer tax id | | | — | |
| duplicate recall | | | — | |

## Verdict

- Gate: PASS / FAIL
- If FAIL: which prompt/parser/model change is next?
- Report path: `packages/ai/eval/reports/<file>.md`

## Notes

- Never commit raw invoices or production text.
- Re-run the same dataset after every prompt/model change.
- Stage D1 (assistant) does not start until this gate passes.
```

- [ ] **Step 2: Commit**

```bash
git add docs/testing/stage-b3-eval-baseline.tdd.md
git commit -m "docs(eval): add baseline evidence template"
```

---

## Self-Review

**Spec coverage (Stage B3 / Phase 1.5):**
- `packages/ai/eval/` with dataset manifest, runner, per-field report → Tasks 1–6.
- 100+ invoices / 200+ text guidance and gitignore for real data → Task 4.
- Metrics: amount, date, category Top-1/Top-3, invoice no/code/buyer tax id, duplicate recall, latency → Tasks 2, 6.
- Reproducible baseline after prompt/model changes → CLI takes the same JSONL and dataset version.
- Gate thresholds and Stage D block → Tasks 3, 6.
- Baseline report in docs → Task 7.

**Placeholder scan:** Only the evidence template contains `TODO` markers by design (it is filled after a real run). All code steps are complete.

**Type consistency:** `TextEvalCase`, `InvoiceEvalCase`, `FieldAccuracy`, `EvalReport`, `ImageAnalysisItem` are defined once in `types.ts` and used by scoring/report/runner.

**Known boundaries:**
- The sample text dataset is synthetic; it validates the harness, not real accuracy. The Stage B gate requires the operator's anonymized 100+ invoices and 200+ text cases.
- Duplicate recall is a field-level proxy (normalized invoice key equality), not a full upload/verification run.
- The CLI calls models directly; it is not part of CI. Only scoring/report tests run in CI via `test:eval`.
- `eval/` is outside the package's main `tsconfig`/Jest roots, so it has its own `eval/tsconfig.json` and `jest.eval.config.js`; `pnpm --filter @sse/ai build` intentionally does not include it.
