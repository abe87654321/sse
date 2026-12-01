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

  it('compares sellerName ignoring whitespace and case', () => {
    const score = scoreInvoiceCase(
      {
        id: 'i2',
        file: 'a.pdf',
        expected: { sellerName: '某 公司' },
      },
      { sellerName: '某公司', status: 'verified' },
    );
    expect(score.sellerName).toBe(true);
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
