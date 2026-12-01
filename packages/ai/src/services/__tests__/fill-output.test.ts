import { FillOutputError, parseFillOutput } from '../fill-output';

const now = new Date('2026-11-30T10:00:00Z');

describe('parseFillOutput', () => {
  it('parses a JSON array and keeps the model date', () => {
    const items = parseFillOutput(
      '[{"categoryName":"交通","amount":"85","expenseDate":"2026-11-29","description":"打车去机场"}]',
      now,
    );
    expect(items).toEqual([
      {
        categoryName: '交通',
        amount: 85,
        expenseDate: '2026-11-29',
        description: '打车去机场',
        dateProvided: true,
      },
    ]);
  });

  it('accepts fenced JSON with surrounding prose', () => {
    const items = parseFillOutput(
      '结果如下：\n```json\n[{"categoryName":"住宿","amount":600,"expenseDate":"2026-11-28","description":"酒店"}]\n```',
      now,
    );
    expect(items[0]).toMatchObject({ categoryName: '住宿', amount: 600 });
  });

  it('falls back to today and marks the date as not provided', () => {
    const items = parseFillOutput('[{"categoryName":"餐饮","amount":50}]', now);
    expect(items[0]).toMatchObject({ expenseDate: '2026-11-30', dateProvided: false });
  });

  it('throws AI_EMPTY_RESPONSE for empty output', () => {
    expect(() => parseFillOutput('', now)).toThrow(FillOutputError);
    try {
      parseFillOutput('', now);
    } catch (error: any) {
      expect(error.code).toBe('AI_EMPTY_RESPONSE');
    }
  });

  it('throws AI_INVALID_OUTPUT for non-array, bad amount, or missing category', () => {
    for (const raw of [
      '{"categoryName":"交通","amount":10}',
      '[{"categoryName":"交通","amount":"abc"}]',
      '[{"amount":10}]',
      'not json',
    ]) {
      expect(() => parseFillOutput(raw, now)).toThrow(FillOutputError);
    }
  });

  it('strips currency symbols and thousands separators from amounts', () => {
    const items = parseFillOutput(
      '[{"categoryName":"交通","amount":"¥1,234.50","expenseDate":"2026-11-29","description":"高铁"}]',
      now,
    );
    expect(items[0].amount).toBe(1234.5);
  });
});
