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

function normalizedText(value?: string): string {
  return String(value ?? '').replace(/\s+/g, '').toLowerCase();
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
    sellerName:
      !expected.sellerName ||
      normalizedText(expected.sellerName) === normalizedText(ocr.sellerName),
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
