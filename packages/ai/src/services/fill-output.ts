import type { ParsedExpenseItem } from '../ports';

export type FillOutputErrorCode = 'AI_EMPTY_RESPONSE' | 'AI_INVALID_OUTPUT';

export class FillOutputError extends Error {
  constructor(
    public code: FillOutputErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'FillOutputError';
  }
}

export interface ExtractedExpenseItem extends ParsedExpenseItem {
  dateProvided: boolean;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function today(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function parseAmount(value: unknown): number {
  const normalized = String(value ?? '')
    .replace(/[¥￥,\s元]/g, '')
    .trim();
  if (!normalized) return Number.NaN;
  return Number(normalized);
}

export function parseFillOutput(
  raw: string,
  now: Date = new Date(),
): ExtractedExpenseItem[] {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    throw new FillOutputError('AI_EMPTY_RESPONSE', '模型没有返回内容');
  }

  const jsonMatch = trimmed.match(/\[[\s\S]*\]/);
  if (!jsonMatch) {
    throw new FillOutputError('AI_INVALID_OUTPUT', '模型输出不是 JSON 数组');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonMatch[0]);
  } catch {
    throw new FillOutputError('AI_INVALID_OUTPUT', '模型输出不是合法 JSON');
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new FillOutputError('AI_INVALID_OUTPUT', '识别结果为空');
  }

  return parsed.map((value: any) => {
    const categoryName = String(value?.categoryName ?? value?.category_name ?? '').trim();
    if (!categoryName) {
      throw new FillOutputError('AI_INVALID_OUTPUT', '识别结果缺少费用类别');
    }

    const amount = parseAmount(value?.amount ?? value?.totalAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      throw new FillOutputError('AI_INVALID_OUTPUT', '识别结果金额不合法');
    }

    const rawDate = String(value?.expenseDate ?? value?.expense_date ?? '').trim();
    const dateProvided = DATE_RE.test(rawDate);
    const expenseDate = dateProvided ? rawDate : today(now);
    const description = String(value?.description ?? '').trim().slice(0, 200);

    return { categoryName, amount, expenseDate, description, dateProvided };
  });
}
