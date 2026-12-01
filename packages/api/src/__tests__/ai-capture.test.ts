import { createHash } from 'crypto';
import { CaptureError, runCapture, suggestCaptureTitle } from '../services/ai-capture';
import type { CaptureDeps } from '../services/ai-capture';

function deps(overrides: Partial<CaptureDeps> = {}): CaptureDeps {
  return {
    catalog: {
      categories: [
        { id: 'c-transport', name: '交通', isActive: true },
        { id: 'c-hotel', name: '住宿', isActive: true },
      ],
      aliases: [
        { categoryId: 'c-transport', alias: '打车', weight: 1 },
        { categoryId: 'c-hotel', alias: '酒店', weight: 1 },
      ],
      promptCategories: [
        { name: '交通', aliases: ['打车'] },
        { name: '住宿', aliases: ['酒店'] },
      ],
    },
    engines: {},
    recordRun: jest.fn(async () => ({ id: 'run-1' })),
    now: () => new Date('2026-11-30T10:00:00Z'),
    ...overrides,
  };
}

describe('runCapture', () => {
  it('turns a multi-item text into resolved capture items', async () => {
    const recordRun = jest.fn(async () => ({ id: 'run-1' }));
    const result = await runCapture(
      {
        userId: 'u1',
        mode: 'text',
        text: '昨天打车 85，酒店两晚 600',
      },
      deps({
        recordRun,
        engines: {
          fill: {
            model: 'qwen2.5:7b',
            analyzeText: async () =>
              '[{"categoryName":"打车","amount":85,"expenseDate":"2026-11-29","description":"打车去机场"},{"categoryName":"酒店","amount":600,"expenseDate":"2026-11-29","description":"酒店两晚"}]',
          },
        },
      }),
    );

    expect(result.runId).toBe('run-1');
    expect(result.mode).toBe('text');
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      categoryId: 'c-transport',
      categoryName: '交通',
      amount: 85,
      confidence: 0.95,
    });
    expect(result.items[1]).toMatchObject({
      categoryId: 'c-hotel',
      categoryName: '住宿',
      confidence: 0.95,
    });
    expect(result.titleSuggestion).toBeTruthy();
    expect(recordRun).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        kind: 'capture_text',
        status: 'success',
        inputHash: createHash('sha256').update('昨天打车 85，酒店两晚 600').digest('hex'),
      }),
    );
    const recorded = (recordRun.mock.calls[0] as any)[0];
    expect(JSON.stringify(recorded.result)).not.toContain('昨天打车');
  });

  it('keeps unknown categories undefined with a CATEGORY_UNKNOWN warning', async () => {
    const result = await runCapture(
      { userId: 'u1', mode: 'text', text: '宠物寄养 200' },
      deps({
        engines: {
          fill: {
            analyzeText: async () =>
              '[{"categoryName":"宠物寄养","amount":200,"expenseDate":"2026-11-30","description":"寄养"}]',
          },
        },
      }),
    );

    expect(result.items[0].categoryId).toBeNull();
    expect(result.items[0].categoryName).toBe('其他');
    expect(result.items[0].warnings).toContain('CATEGORY_UNKNOWN');
    expect(result.warnings).toEqual([
      expect.objectContaining({ code: 'CATEGORY_UNKNOWN', itemIndex: 0 }),
    ]);
  });

  it('maps an invoice into one item with invoice metadata', async () => {
    const result = await runCapture(
      {
        userId: 'u1',
        mode: 'invoice',
        invoiceFiles: [{ buffer: Buffer.from('pdf'), fileName: 'taxi.pdf' }],
      },
      deps({
        engines: {
          invoice: {
            engine: 'mineru',
            parseInvoice: async () => ({
              invoiceNo: '12345678',
              invoiceCode: '033001900111',
              totalAmount: 85,
              invoiceDate: '2026-11-29',
              sellerName: '某出租车公司',
              status: 'verified',
            }),
          },
        },
      }),
    );

    expect(result.items[0]).toMatchObject({
      amount: 85,
      expenseDate: '2026-11-29',
      description: '某出租车公司',
    });
    expect(result.invoice).toMatchObject({
      invoiceNo: '12345678',
      invoiceCode: '033001900111',
      totalAmount: 85,
    });
  });

  it('throws AI_DISABLED when the required engine is missing, and records a failed run', async () => {
    const recordRun = jest.fn(async () => ({ id: 'run-failed' }));
    await expect(
      runCapture(
        { userId: 'u1', mode: 'image', imageBase64: 'abc' },
        deps({ recordRun, engines: {} }),
      ),
    ).rejects.toMatchObject({ code: 'AI_DISABLED', status: 503 });
    expect(recordRun).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed', errorCode: 'AI_DISABLED' }),
    );
  });

  it('maps an invalid model output to AI_INVALID_OUTPUT', async () => {
    await expect(
      runCapture(
        { userId: 'u1', mode: 'text', text: 'x' },
        deps({
          engines: { fill: { analyzeText: async () => 'not json' } },
        }),
      ),
    ).rejects.toMatchObject({ code: 'AI_INVALID_OUTPUT', status: 422 });
  });
});

describe('suggestCaptureTitle', () => {
  it('uses the description for a single item', () => {
    expect(
      suggestCaptureTitle(
        [
          {
            categoryId: 'c1',
            categoryName: '交通',
            amount: 85,
            expenseDate: '2026-11-29',
            description: '打车去机场',
            confidence: 0.95,
            warnings: [],
          },
        ],
        new Date('2026-11-30T10:00:00Z'),
      ),
    ).toBe('11月打车去机场');
  });

  it('lists categories for multiple items', () => {
    expect(
      suggestCaptureTitle(
        [
          {
            categoryId: 'c1',
            categoryName: '交通',
            amount: 85,
            expenseDate: '2026-11-29',
            description: '打车',
            confidence: 0.95,
            warnings: [],
          },
          {
            categoryId: 'c2',
            categoryName: '住宿',
            amount: 600,
            expenseDate: '2026-11-29',
            description: '酒店',
            confidence: 0.95,
            warnings: [],
          },
        ],
        new Date('2026-11-30T10:00:00Z'),
      ),
    ).toBe('11月报销（交通/住宿）');
  });
});
