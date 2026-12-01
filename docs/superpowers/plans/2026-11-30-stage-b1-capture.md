# Stage B1: Capture Workbench Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a unified `POST /ai/capture` (text / image / invoice), dynamic category resolution from the database, default confidence + source + warnings, and a `CaptureWorkbench` + `CaptureReviewSheet` UI that produces an editable draft instead of silently filling the form.

**Architecture:** Strict parsing and category matching are pure modules in `@sse/ai` and `@sse/api`; `ai-capture.ts` orchestrates engines through injectable ports and records one `ai_runs` row per request (no raw text). `POST /ai/capture` mounts a per-user limiter and is gated by `AI_CAPTURE_V2`. The Web gets a new workbench component plus a review sheet, both behind `VITE_AI_CAPTURE_V2`; the existing AI card is hidden only when the flag is on.

**Tech Stack:** TypeScript, Express 4, multer, Jest + ts-jest, Vue 3 + Vitest, existing `@sse/ai` providers and `@sse/db` repositories.

**Prerequisite:** `2026-11-30-stage-b2-ai-runs.md` must be merged first (migration 030 + `PgAiRunRepo` + `PgCategoryAliasRepo` + `parent_id`).

---

## File Structure

**Shared / AI**
- Create: `packages/shared/src/types/ai-capture.ts`
- Modify: `packages/shared/src/types/index.ts`
- Modify: `packages/shared/src/types/invoice.ts` (extended invoice fields + line items)
- Modify: `packages/ai/src/prompts/fill-prompt.ts` (dynamic categories)
- Create: `packages/ai/src/services/fill-output.ts` (strict parser)
- Modify: `packages/ai/src/services/index.ts`
- Modify: `packages/ai/src/prompts/invoice-prompt.ts`
- Modify: `packages/ai/src/providers/vision-ocr-provider.ts`
- Modify: `packages/ai/src/providers/mineru-provider.ts`

**API**
- Create: `packages/api/src/services/category-resolver.ts`
- Create: `packages/api/src/services/capture-catalog.ts`
- Create: `packages/api/src/services/ai-capture.ts`
- Modify: `packages/api/src/routes/ai.ts`
- Modify: `.env.example`

**Web**
- Create: `packages/web/src/types/ai-capture.ts`
- Create: `packages/web/src/api/ai-capture.ts`
- Create: `packages/web/src/components/ConfidenceChip.vue`
- Create: `packages/web/src/components/CaptureReviewSheet.vue`
- Create: `packages/web/src/components/CaptureWorkbench.vue`
- Modify: `packages/web/src/pages/ExpenseForm.vue`

**Tests**
- `packages/ai/src/services/__tests__/fill-output.test.ts`
- `packages/ai/src/prompts/__tests__/fill-prompt.test.ts`
- `packages/ai/src/providers/__tests__/mineru-extract-fields.test.ts`
- `packages/api/src/__tests__/category-resolver.test.ts`
- `packages/api/src/__tests__/capture-catalog.test.ts`
- `packages/api/src/__tests__/ai-capture.test.ts`
- `packages/api/src/__tests__/ai-capture-route.test.ts`
- `packages/web/src/__tests__/capture-review-sheet.test.ts`
- `packages/web/src/__tests__/capture-workbench.test.ts`

---

### Task 1: Shared capture types and extended invoice fields

**Files:**
- Create: `packages/shared/src/types/ai-capture.ts`
- Modify: `packages/shared/src/types/invoice.ts`
- Modify: `packages/shared/src/types/index.ts`

- [ ] **Step 1: Extend the invoice result**

Replace `packages/shared/src/types/invoice.ts` with:

```typescript
export interface OcrLineItem {
  name: string;
  amount: number;
  taxRate?: number;
  quantity?: number;
}

export type OcrResult = {
  invoiceNo?: string;
  invoiceCode?: string;
  checkCode?: string;
  buyerTaxId?: string;
  invoiceType?: string;
  amount?: number;
  taxAmount?: number;
  totalAmount?: number;
  invoiceDate?: string;
  sellerName?: string;
  buyerName?: string;
  fieldConfidence?: Record<string, number>;
  lineItems?: OcrLineItem[];
  rawText?: string;
  parserVersion?: number;
  status: string;
};

import type { InvoiceVerificationResult, VerificationStatus } from './invoice-verification';

export type Invoice = {
  id: string;
  itemId: string;
  fileName: string;
  fileFormat: string;
  fileSize: number;
  storageKey: string;
  storageBucket: string;
  checksum: string;
  invoiceNo?: string;
  ocrResult?: OcrResult;
  verificationStatus?: VerificationStatus;
  verificationResult?: InvoiceVerificationResult;
  verifiedAt?: Date;
  uploadedAt: Date;
};
```

- [ ] **Step 2: Create capture types**

Create `packages/shared/src/types/ai-capture.ts`:

```typescript
import type { OcrLineItem } from './invoice';

export type CaptureMode = 'text' | 'image' | 'invoice';

export interface CaptureSource {
  kind: CaptureMode;
  text?: string;
  page?: number;
  bbox?: [number, number, number, number];
}

export interface CaptureItem {
  categoryId: string | null;
  categoryName: string;
  amount: number;
  expenseDate: string;
  description: string;
  confidence: number;
  source?: CaptureSource;
  warnings: string[];
}

export interface CaptureWarning {
  code: string;
  message: string;
  itemIndex?: number;
}

export interface CaptureInvoice {
  invoiceNo?: string;
  invoiceCode?: string;
  checkCode?: string;
  buyerTaxId?: string;
  invoiceType?: string;
  totalAmount?: number;
  sellerName?: string;
  buyerName?: string;
  invoiceDate?: string;
  fileName?: string;
  fieldConfidence?: Record<string, number>;
  lineItems?: OcrLineItem[];
}

export interface CaptureEngineMeta {
  fill?: string;
  vision?: string;
  ocr?: string;
}

export interface CaptureResult {
  runId: string;
  mode: CaptureMode;
  items: CaptureItem[];
  titleSuggestion?: string;
  invoice?: CaptureInvoice;
  warnings: CaptureWarning[];
  engine: CaptureEngineMeta;
  elapsedMs: number;
}
```

- [ ] **Step 3: Export the new types**

In `packages/shared/src/types/index.ts`:

Change:
```typescript
export type { Invoice, OcrResult } from './invoice';
```
to:
```typescript
export type { Invoice, OcrResult, OcrLineItem } from './invoice';
```

Append:
```typescript
export type {
  CaptureMode,
  CaptureSource,
  CaptureItem,
  CaptureWarning,
  CaptureInvoice,
  CaptureEngineMeta,
  CaptureResult,
} from './ai-capture';
```

- [ ] **Step 4: Build**

Run:
```bash
pnpm --filter @sse/shared build
```
Expected: build succeeds.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/types/ai-capture.ts packages/shared/src/types/invoice.ts packages/shared/src/types/index.ts
git commit -m "feat(shared): add capture result and extended invoice types"
```

---

### Task 2: Strict fill-output parser

**Files:**
- Create: `packages/ai/src/services/fill-output.ts`
- Modify: `packages/ai/src/services/index.ts`
- Test: `packages/ai/src/services/__tests__/fill-output.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/ai/src/services/__tests__/fill-output.test.ts`:

```typescript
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/ai test -- fill-output.test.ts
```
Expected: FAIL with missing module.

- [ ] **Step 3: Implement the parser**

Create `packages/ai/src/services/fill-output.ts`:

```typescript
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
```

- [ ] **Step 4: Export the parser**

In `packages/ai/src/services/index.ts`, add:

```typescript
export { FillOutputError, parseFillOutput } from './fill-output';
export type { ExtractedExpenseItem, FillOutputErrorCode } from './fill-output';
```

- [ ] **Step 5: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/ai test -- fill-output.test.ts
```
Expected: PASS — 6 tests.

- [ ] **Step 6: Commit**

```bash
git add packages/ai/src/services/fill-output.ts packages/ai/src/services/index.ts packages/ai/src/services/__tests__/fill-output.test.ts
git commit -m "feat(ai): add strict fill output parser"
```

---

### Task 3: Dynamic category prompt

**Files:**
- Modify: `packages/ai/src/prompts/fill-prompt.ts`
- Test: `packages/ai/src/prompts/__tests__/fill-prompt.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/ai/src/prompts/__tests__/fill-prompt.test.ts`:

```typescript
import { buildFillPrompt } from '../fill-prompt';

describe('buildFillPrompt', () => {
  it('lists database categories and aliases instead of the hardcoded eight', () => {
    const prompt = buildFillPrompt([
      { name: '交通', aliases: ['打车', '高铁'] },
      { name: '宠物寄养' },
    ]);

    expect(prompt).toContain('交通（别名：打车、高铁）');
    expect(prompt).toContain('宠物寄养');
    expect(prompt).not.toContain('"办公用品" "通讯" "培训"');
  });

  it('falls back to the default category list when no categories are supplied', () => {
    const prompt = buildFillPrompt();
    expect(prompt).toContain('交通');
    expect(prompt).toContain('其他');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/ai test -- fill-prompt.test.ts
```
Expected: FAIL — `buildFillPrompt` ignores the argument.

- [ ] **Step 3: Rewrite the prompt builder**

Replace `packages/ai/src/prompts/fill-prompt.ts` with:

```typescript
export interface PromptCategory {
  name: string;
  aliases?: string[];
}

export const DEFAULT_FILL_CATEGORIES: PromptCategory[] = [
  { name: '交通' },
  { name: '住宿' },
  { name: '餐饮' },
  { name: '招待' },
  { name: '办公用品' },
  { name: '通讯' },
  { name: '培训' },
  { name: '其他' },
];

function categoryLines(categories: PromptCategory[]): string {
  return categories
    .filter((category) => category.name)
    .map((category) => {
      const aliases = (category.aliases ?? []).filter(Boolean);
      return aliases.length > 0
        ? `- ${category.name}（别名：${aliases.join('、')}）`
        : `- ${category.name}`;
    })
    .join('\n');
}

export function buildFillPrompt(categories: PromptCategory[] = DEFAULT_FILL_CATEGORIES): string {
  const list = categoryLines(categories.length > 0 ? categories : DEFAULT_FILL_CATEGORIES);

  return `你是一个智能费用识别助手。从用户提供的文字或图片中提取费用明细。

返回 JSON 数组，每项包含：
- categoryName: 费用类别，必须从以下选项中选择一个（优先使用与描述最接近的类别；无法判断时用“其他”）：
${list}
- amount: 金额（数字，不要带单位）
- expenseDate: 费用日期 (YYYY-MM-DD，如果没有提到日期，用今天的日期)
- description: 简要说明（20字以内）

规则：
1. 如果用户提到了多项费用，分开列出
2. 金额单位默认为人民币元
3. 尽量根据别名推断类别
4. 只返回 JSON 数组，不要加任何解释

示例输入："打车去机场85元，酒店两晚600"
示例输出：[{"categoryName":"交通","amount":85,"expenseDate":"2026-07-06","description":"打车去机场"},{"categoryName":"住宿","amount":600,"expenseDate":"2026-07-06","description":"酒店两晚"}]`;
}

export const SMART_FILL_PROMPT = buildFillPrompt();
```

Then update `packages/ai/src/prompts/index.ts` so the new type is re-exported from `@sse/ai`:

```typescript
export { SMART_FILL_PROMPT, buildFillPrompt } from './fill-prompt';
export type { PromptCategory } from './fill-prompt';
```

- [ ] **Step 4: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/ai test -- fill-prompt.test.ts
```
Expected: PASS — 2 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/ai/src/prompts/fill-prompt.ts packages/ai/src/prompts/__tests__/fill-prompt.test.ts
git commit -m "feat(ai): build fill prompt from database categories"
```

---

### Task 4: Invoice fields and line items

**Files:**
- Modify: `packages/ai/src/prompts/invoice-prompt.ts`
- Modify: `packages/ai/src/providers/vision-ocr-provider.ts`
- Modify: `packages/ai/src/providers/mineru-provider.ts`
- Test: `packages/ai/src/providers/__tests__/mineru-extract-fields.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/ai/src/providers/__tests__/mineru-extract-fields.test.ts`:

```typescript
import { extractInvoiceDataFromMarkdown } from '../mineru-provider';

describe('extractInvoiceDataFromMarkdown extended fields', () => {
  it('extracts invoice code, check code, buyer tax id, and invoice type', () => {
    const result = extractInvoiceDataFromMarkdown(`
      增值税专用发票
      发票代码：033001900111
      发票号码：12345678
      校验码：12345678901234567890
      购方名称：某某科技有限公司
      购方纳税人识别号：91330100MA2XXXXX1A
      开票日期：2026年11月20日
      价税合计（小写）¥600.00
    `);

    expect(result.invoiceCode).toBe('033001900111');
    expect(result.invoiceNo).toBe('12345678');
    expect(result.checkCode).toBe('567890');
    expect(result.buyerTaxId).toBe('91330100MA2XXXXX1A');
    expect(result.invoiceType).toBe('增值税专用发票');
    expect(result.totalAmount).toBe(600);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/ai test -- mineru-extract-fields.test.ts
```
Expected: FAIL — the new fields are `undefined`.

- [ ] **Step 3: Update the invoice prompt**

Replace `packages/ai/src/prompts/invoice-prompt.ts` with:

```typescript
export const INVOICE_OCR_PROMPT = `你是一个专业的发票识别助手。请从图片中提取发票信息，以 JSON 格式返回。

需要提取的字段：
- invoice_no: 发票号码
- invoice_code: 发票代码（纸质/数电老票，没有则 null）
- check_code: 校验码后 6 位（增值税普通发票，没有则 null）
- buyer_tax_id: 购方纳税人识别号
- invoice_type: 发票类型（增值税专用发票/增值税普通发票/电子发票/出租车票等）
- amount: 不含税金额（数字）
- tax_amount: 税额（数字）
- total_amount: 价税合计（数字）
- invoice_date: 开票日期 (YYYY-MM-DD)
- seller_name: 销方名称
- buyer_name: 购方名称
- line_items: 明细行数组，每项 { name, amount, tax_rate?, quantity? }；没有明细时返回 []
- field_confidence: 字段级置信度对象，例如 { "total_amount": 0.98 }；无法判断时省略

如果某个字段无法识别，值设为 null。

只返回 JSON，不要加任何解释。`;

export function buildInvoicePrompt(): string {
  return INVOICE_OCR_PROMPT;
}
```

- [ ] **Step 4: Map the new fields in the vision provider**

In `packages/ai/src/providers/vision-ocr-provider.ts`, replace `mapModelFields` with:

```typescript
function mapModelFields(parsed: any): Partial<OcrResult> {
  return {
    invoiceNo: pickString(parsed.invoice_no, parsed.invoiceNo),
    invoiceCode: pickString(parsed.invoice_code, parsed.invoiceCode),
    checkCode: pickString(parsed.check_code, parsed.checkCode),
    buyerTaxId: pickString(parsed.buyer_tax_id, parsed.buyerTaxId),
    invoiceType: pickString(parsed.invoice_type, parsed.invoiceType),
    amount: pickNumber(parsed.amount),
    taxAmount: pickNumber(parsed.tax_amount, parsed.taxAmount),
    totalAmount: pickNumber(parsed.total_amount, parsed.totalAmount),
    invoiceDate: pickString(parsed.invoice_date, parsed.invoiceDate),
    sellerName: pickString(parsed.seller_name, parsed.sellerName),
    buyerName: pickString(parsed.buyer_name, parsed.buyerName),
    lineItems: mapLineItems(parsed.line_items ?? parsed.lineItems),
    fieldConfidence: mapConfidence(parsed.field_confidence ?? parsed.fieldConfidence),
    rawText: pickString(parsed.rawText),
    parserVersion: pickNumber(parsed.parserVersion),
  };
}

function mapLineItems(value: any): OcrLineItem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .map((item: any) => ({
      name: pickString(item?.name),
      amount: pickNumber(item?.amount),
      taxRate: pickNumber(item?.tax_rate, item?.taxRate),
      quantity: pickNumber(item?.quantity),
    }))
    .filter((item): item is { name: string; amount: number; taxRate?: number; quantity?: number } =>
      Boolean(item.name) && Number.isFinite(item.amount),
    );
  return items.length > 0 ? items : undefined;
}

function mapConfidence(value: any): Record<string, number> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const entries = Object.entries(value)
    .map(([key, raw]) => [key, Number(raw)] as const)
    .filter(([, number]) => Number.isFinite(number));
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}
```

Update the import at the top:

```typescript
import type { OcrLineItem, OcrResult } from '@sse/shared';
```

- [ ] **Step 5: Extract the new fields from MinerU markdown**

In `packages/ai/src/providers/mineru-provider.ts`, first stop treating the invoice code as the invoice number. Replace the existing `invoiceNo` assignment with:

```typescript
  const invoiceNo =
    findFirst(flat, [
      /(?:发票号码|发票号|回单编号|业务回单号|流水号|凭证号|Invoice\s*No\.?)[\s:：]*([A-Za-z0-9]{8,30})/i,
    ])
    || lineValue(text, ['发票号码', '发票号', 'InvoiceNo', '回单编号', '业务回单号', '流水号', '凭证号'])
    || invoiceNumberFromFileName(fileName);
```

Then, before the `return` block, add:

```typescript
  const invoiceCode = findFirst(flat, [
    /(?:发票代码)[\s:：]*([A-Za-z0-9]{10,20})/i,
  ]) || lineValue(text, ['发票代码']);

  const checkCode = (lineValue(text, ['校验码']) ?? '').replace(/\D/g, '').slice(-6) || undefined;

  const buyerTaxId = lineValue(text, [
    '购方纳税人识别号',
    '购买方纳税人识别号',
    '购方税号',
    '购买方税号',
  ]);

  const invoiceType = findFirst(text, [
    /(增值税专用发票|增值税普通发票|电子发票（专用发票）|电子发票（普通发票）|出租车票|机动车销售统一发票)/,
  ]);
```

Also update `lineValue` so values start after an optional label colon:

```typescript
      const cleaned = after
        .replace(/^[\s:：]+/, '')
        .split('|')
        .map((part) => part.replace(/[*#]/g, '').trim())
        .find((part) => part.length > 0);
```

Change the return object to include:

```typescript
  return {
    invoiceNo,
    invoiceCode,
    checkCode,
    buyerTaxId,
    invoiceType,
    amount,
    totalAmount,
    invoiceDate,
    sellerName: lineValue(text, ['销方名称', '销售方名称', '销售方', 'SellerName']),
    buyerName: lineValue(text, ['购方名称', '购买方名称', '购买方', 'BuyerName']),
    taxAmount,
    rawText: text.slice(0, 8000),
    parserVersion: MINERU_PARSER_VERSION,
    status: 'verified',
  };
```

- [ ] **Step 6: Run the tests and build**

Run:
```bash
pnpm --filter @sse/ai test -- mineru-extract-fields.test.ts
pnpm --filter @sse/ai test
pnpm --filter @sse/ai build
```
Expected: new test passes; existing AI tests still pass; build succeeds.

- [ ] **Step 7: Commit**

```bash
git add packages/ai/src/prompts/invoice-prompt.ts packages/ai/src/providers/vision-ocr-provider.ts packages/ai/src/providers/mineru-provider.ts packages/ai/src/providers/__tests__/mineru-extract-fields.test.ts
git commit -m "feat(ai): extract invoice code, buyer tax id, and line items"
```

---

### Task 5: Category resolver

**Files:**
- Create: `packages/api/src/services/category-resolver.ts`
- Test: `packages/api/src/__tests__/category-resolver.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/api/src/__tests__/category-resolver.test.ts`:

```typescript
import { normalizeCategoryText, resolveCategory } from '../services/category-resolver';

const categories = [
  { id: 'c-transport', name: '交通', isActive: true },
  { id: 'c-hotel', name: '住宿', isActive: true },
  { id: 'c-old', name: '旧类别', isActive: false },
];
const aliases = [
  { categoryId: 'c-transport', alias: '打车', weight: 1 },
  { categoryId: 'c-hotel', alias: '酒店', weight: 1 },
  { categoryId: 'c-old', alias: '老别名', weight: 1 },
];

describe('resolveCategory', () => {
  it('normalizes case and whitespace', () => {
    expect(normalizeCategoryText(' 打 车 ')).toBe('打车');
  });

  it('matches an exact active category name', () => {
    expect(resolveCategory('交通', categories, aliases)).toEqual({
      categoryId: 'c-transport',
      categoryName: '交通',
      matchedBy: 'name',
    });
  });

  it('matches an alias to its active category', () => {
    expect(resolveCategory(' 酒店 ', categories, aliases)).toMatchObject({
      categoryId: 'c-hotel',
      categoryName: '住宿',
      matchedBy: 'alias',
    });
  });

  it('returns null + CATEGORY_UNKNOWN for unknown categories', () => {
    expect(resolveCategory('宠物寄养', categories, aliases)).toEqual({
      categoryId: null,
      categoryName: '其他',
      matchedBy: 'none',
      warning: 'CATEGORY_UNKNOWN',
    });
  });

  it('ignores aliases that point to inactive categories', () => {
    expect(resolveCategory('老别名', categories, aliases).categoryId).toBeNull();
  });

  it('never returns a hardcoded UUID for empty input', () => {
    expect(resolveCategory('', categories, aliases).categoryId).toBeNull();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/api test -- category-resolver.test.ts
```
Expected: FAIL with missing module.

- [ ] **Step 3: Implement the resolver**

Create `packages/api/src/services/category-resolver.ts`:

```typescript
export interface CategoryRow {
  id: string;
  name: string;
  parentId?: string | null;
  isActive?: boolean;
}

export interface CategoryAliasRow {
  categoryId: string;
  alias: string;
  weight?: number;
}

export interface CategoryResolution {
  categoryId: string | null;
  categoryName: string;
  matchedBy: 'name' | 'alias' | 'none';
  warning?: 'CATEGORY_UNKNOWN';
}

export function normalizeCategoryText(value: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

function unknownCategory(): CategoryResolution {
  return {
    categoryId: null,
    categoryName: '其他',
    matchedBy: 'none',
    warning: 'CATEGORY_UNKNOWN',
  };
}

export function resolveCategory(
  rawName: string | null | undefined,
  categories: CategoryRow[],
  aliases: CategoryAliasRow[],
): CategoryResolution {
  const target = normalizeCategoryText(rawName ?? '');
  if (!target) return unknownCategory();

  const active = categories.filter((category) => category.isActive !== false);

  const byName = active.find(
    (category) => normalizeCategoryText(category.name) === target,
  );
  if (byName) {
    return { categoryId: byName.id, categoryName: byName.name, matchedBy: 'name' };
  }

  const alias = aliases
    .filter((entry) => normalizeCategoryText(entry.alias) === target)
    .sort((a, b) => (b.weight ?? 1) - (a.weight ?? 1))[0];
  if (alias) {
    const category = active.find((entry) => entry.id === alias.categoryId);
    if (category) {
      return {
        categoryId: category.id,
        categoryName: category.name,
        matchedBy: 'alias',
      };
    }
  }

  return unknownCategory();
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/api test -- category-resolver.test.ts
```
Expected: PASS — 6 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/services/category-resolver.ts packages/api/src/__tests__/category-resolver.test.ts
git commit -m "feat(api): resolve categories from names and aliases"
```

---

### Task 6: Capture catalog loader

**Files:**
- Create: `packages/api/src/services/capture-catalog.ts`
- Test: `packages/api/src/__tests__/capture-catalog.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/api/src/__tests__/capture-catalog.test.ts`:

```typescript
import { loadCaptureCatalog } from '../services/capture-catalog';

function fakeDb(rowsBySql: Array<{ match: string; rows: any[] }>) {
  return {
    query: jest.fn(async (sql: string) => {
      const match = rowsBySql.find((entry) => sql.includes(entry.match));
      return { rows: match?.rows ?? [] };
    }),
  };
}

describe('loadCaptureCatalog', () => {
  it('groups aliases by category and builds prompt categories', async () => {
    const db = fakeDb([
      {
        match: 'FROM expense_categories',
        rows: [
          { id: 'c1', name: '交通', parent_id: null, is_active: true },
          { id: 'c2', name: '住宿', parent_id: null, is_active: true },
        ],
      },
      {
        match: 'FROM expense_category_aliases',
        rows: [
          { category_id: 'c1', alias: '打车', weight: '1.00' },
          { category_id: 'c1', alias: '高铁', weight: '1.00' },
          { category_id: 'c2', alias: '酒店', weight: '1.00' },
        ],
      },
    ]);

    const catalog = await loadCaptureCatalog(db as any);

    expect(catalog.categories).toEqual([
      { id: 'c1', name: '交通', parentId: null, isActive: true },
      { id: 'c2', name: '住宿', parentId: null, isActive: true },
    ]);
    expect(catalog.aliases).toHaveLength(3);
    expect(catalog.promptCategories).toEqual([
      { name: '交通', aliases: ['打车', '高铁'] },
      { name: '住宿', aliases: ['酒店'] },
    ]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/api test -- capture-catalog.test.ts
```
Expected: FAIL with missing module.

- [ ] **Step 3: Implement the loader**

Create `packages/api/src/services/capture-catalog.ts`:

```typescript
import { pool } from '@sse/db';
import type { Queryable } from '@sse/db';
import type { PromptCategory } from '@sse/ai';
import type { CategoryAliasRow, CategoryRow } from './category-resolver';

export interface CaptureCatalog {
  categories: CategoryRow[];
  aliases: CategoryAliasRow[];
  promptCategories: PromptCategory[];
}

export async function loadCaptureCatalog(db: Queryable = pool): Promise<CaptureCatalog> {
  const [categoryResult, aliasResult] = await Promise.all([
    db.query(
      `SELECT id, name, parent_id, is_active
         FROM expense_categories
        WHERE is_active = true
        ORDER BY sort_order, name`,
    ),
    db.query(
      `SELECT category_id, alias, weight
         FROM expense_category_aliases
        ORDER BY weight DESC, alias`,
    ),
  ]);

  const categories: CategoryRow[] = categoryResult.rows.map((row: any) => ({
    id: row.id,
    name: row.name,
    parentId: row.parent_id ?? null,
    isActive: row.is_active !== false,
  }));

  const aliases: CategoryAliasRow[] = aliasResult.rows.map((row: any) => ({
    categoryId: row.category_id,
    alias: row.alias,
    weight: Number(row.weight),
  }));

  const aliasesByCategory = new Map<string, string[]>();
  for (const alias of aliases) {
    const list = aliasesByCategory.get(alias.categoryId) ?? [];
    list.push(alias.alias);
    aliasesByCategory.set(alias.categoryId, list);
  }

  const promptCategories: PromptCategory[] = categories.map((category) => ({
    name: category.name,
    aliases: aliasesByCategory.get(category.id) ?? [],
  }));

  return { categories, aliases, promptCategories };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/api test -- capture-catalog.test.ts
```
Expected: PASS — 1 test.

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/services/capture-catalog.ts packages/api/src/__tests__/capture-catalog.test.ts
git commit -m "feat(api): load categories and aliases for capture"
```

---

### Task 7: Capture orchestrator

**Files:**
- Create: `packages/api/src/services/ai-capture.ts`
- Test: `packages/api/src/__tests__/ai-capture.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/api/src/__tests__/ai-capture.test.ts`:

```typescript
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/api test -- ai-capture.test.ts
```
Expected: FAIL with missing module.

- [ ] **Step 3: Implement the orchestrator**

Create `packages/api/src/services/ai-capture.ts`:

```typescript
import { createHash } from 'crypto';
import { FillOutputError, buildFillPrompt, parseFillOutput } from '@sse/ai';
import type {
  CaptureEngineMeta,
  CaptureInvoice,
  CaptureItem,
  CaptureMode,
  CaptureResult,
  CaptureWarning,
  OcrResult,
  RecordAiRunInput,
} from '@sse/shared';
import { resolveCategory } from './category-resolver';
import type { CaptureCatalog } from './capture-catalog';

export class CaptureError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'CaptureError';
  }
}

export interface CaptureFillEngine {
  model?: string;
  analyzeText(text: string, prompt: string): Promise<string>;
}

export interface CaptureVisionEngine {
  model?: string;
  analyzeImage(imageBase64: string, prompt: string, mimeType: string): Promise<string>;
}

export interface CaptureInvoiceEngine {
  engine?: string;
  parseInvoice(fileBuffer: Buffer, fileName: string): Promise<OcrResult>;
}

export interface CaptureEngines {
  fill?: CaptureFillEngine;
  vision?: CaptureVisionEngine;
  invoice?: CaptureInvoiceEngine;
}

export interface CaptureDeps {
  catalog: CaptureCatalog;
  engines: CaptureEngines;
  recordRun: (input: RecordAiRunInput) => Promise<{ id: string }>;
  now?: () => Date;
  companyTaxId?: string;
}

export interface CaptureInput {
  userId: string;
  mode: CaptureMode;
  text?: string;
  imageBase64?: string;
  imageMimeType?: string;
  invoiceFiles?: Array<{ buffer: Buffer; fileName: string }>;
  reportId?: string | null;
}

const MAX_TEXT_LENGTH = 2000;

export function suggestCaptureTitle(items: CaptureItem[], now: Date): string {
  if (items.length === 0) return '';
  const month = `${now.getMonth() + 1}月`;
  const categories = [
    ...new Set(items.map((item) => item.categoryName).filter((name) => name && name !== '其他')),
  ];

  if (items.length === 1) {
    return `${month}${items[0].description || items[0].categoryName || '报销'}`;
  }
  if (categories.length === 1) return `${month}${categories[0]}报销`;
  if (categories.length > 1) {
    return `${month}报销（${categories.slice(0, 2).join('/')}）`;
  }
  return `${month}报销`;
}

function hashOf(parts: Array<string | Buffer>): string {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
}

function mapOcrInvoice(ocr: OcrResult, fileName: string): CaptureInvoice {
  return {
    invoiceNo: ocr.invoiceNo,
    invoiceCode: ocr.invoiceCode,
    checkCode: ocr.checkCode,
    buyerTaxId: ocr.buyerTaxId,
    invoiceType: ocr.invoiceType,
    totalAmount: ocr.totalAmount,
    sellerName: ocr.sellerName,
    buyerName: ocr.buyerName,
    invoiceDate: ocr.invoiceDate,
    fileName,
    fieldConfidence: ocr.fieldConfidence,
    lineItems: ocr.lineItems,
  };
}

function confidenceFor(
  resolution: ReturnType<typeof resolveCategory>,
  amount: number,
  dateProvided: boolean,
): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0.3;
  if (resolution.categoryId === null || !dateProvided) return 0.5;
  if (resolution.matchedBy === 'alias') return 0.95;
  if (resolution.matchedBy === 'name') return 0.8;
  return 0.5;
}

function buildItem(
  catalog: CaptureCatalog,
  raw: {
    categoryName: string;
    amount: number;
    expenseDate: string;
    description: string;
    dateProvided: boolean;
  },
  source: CaptureItem['source'],
): { item: CaptureItem; warning?: CaptureWarning } {
  const resolution = resolveCategory(raw.categoryName, catalog.categories, catalog.aliases);
  const warnings: string[] = [];
  let warning: CaptureWarning | undefined;

  if (resolution.warning) {
    warnings.push(resolution.warning);
    warning = {
      code: resolution.warning,
      message: `类别“${raw.categoryName}”无法匹配，请手动选择`,
    };
  }
  if (!raw.dateProvided) {
    warnings.push('DATE_FALLBACK');
  }
  if (!(raw.amount > 0)) {
    warnings.push('AMOUNT_MISSING');
  }

  return {
    item: {
      categoryId: resolution.categoryId,
      categoryName: resolution.categoryName,
      amount: raw.amount,
      expenseDate: raw.expenseDate,
      description: raw.description,
      confidence: confidenceFor(resolution, raw.amount, raw.dateProvided),
      source,
      warnings,
    },
    warning,
  };
}

function normalizeImageBase64(value: string): string {
  return String(value || '').replace(/^data:image\/\w+;base64,/, '');
}

export async function runCapture(
  input: CaptureInput,
  deps: CaptureDeps,
): Promise<CaptureResult> {
  const now = deps.now ?? (() => new Date());
  const startedAt = Date.now();

  let kind: RecordAiRunInput['kind'] | undefined;
  let engineName: string | undefined;
  let model: string | undefined;
  let inputHash = '';
  let status: RecordAiRunInput['status'] = 'success';

  try {
    let items: CaptureItem[] = [];
    const globalWarnings: CaptureWarning[] = [];
    let invoice: CaptureInvoice | undefined;
    const engineMeta: CaptureEngineMeta = {};

    if (input.mode === 'text') {
      const text = String(input.text || '').trim();
      if (!text) throw new CaptureError(400, 'INVALID_PARAMS', '请输入要识别的文字');
      if (text.length > MAX_TEXT_LENGTH) {
        throw new CaptureError(400, 'INVALID_PARAMS', '文字过长，请分段后再识别');
      }
      if (!deps.engines.fill) {
        throw new CaptureError(503, 'AI_DISABLED', '文字识别引擎未启用');
      }

      kind = 'capture_text';
      engineName = 'fill';
      model = deps.engines.fill.model;
      inputHash = hashOf([text]);

      const prompt = buildFillPrompt(deps.catalog.promptCategories);
      const raw = await deps.engines.fill.analyzeText(text, prompt);
      const extracted = parseFillOutput(raw, now());

      for (const item of extracted) {
        const built = buildItem(
          deps.catalog,
          item,
          { kind: 'text', text: text.slice(0, 200) },
        );
        items.push(built.item);
        if (built.warning) {
          globalWarnings.push({ ...built.warning, itemIndex: items.length - 1 });
        }
      }
      engineMeta.fill = model;
    } else if (input.mode === 'image') {
      if (!input.imageBase64) {
        throw new CaptureError(400, 'INVALID_PARAMS', '请提供图片');
      }
      if (!deps.engines.vision) {
        throw new CaptureError(503, 'AI_DISABLED', '截图识别引擎未启用');
      }

      kind = 'capture_image';
      engineName = 'vision';
      model = deps.engines.vision.model;
      const base64 = normalizeImageBase64(input.imageBase64);
      inputHash = hashOf([base64]);

      const prompt = buildFillPrompt(deps.catalog.promptCategories);
      const raw = await deps.engines.vision.analyzeImage(
        base64,
        prompt,
        input.imageMimeType || 'image/png',
      );
      const extracted = parseFillOutput(raw, now());

      for (const item of extracted) {
        const built = buildItem(deps.catalog, item, { kind: 'image' });
        items.push(built.item);
        if (built.warning) {
          globalWarnings.push({ ...built.warning, itemIndex: items.length - 1 });
        }
      }
      engineMeta.vision = model;
    } else {
      const files = input.invoiceFiles ?? [];
      if (files.length === 0) {
        throw new CaptureError(400, 'INVALID_PARAMS', '请上传发票文件');
      }
      if (!deps.engines.invoice) {
        throw new CaptureError(503, 'OCR_DISABLED', '发票 OCR 引擎未启用');
      }

      kind = 'capture_invoice';
      engineName = deps.engines.invoice.engine ?? 'ocr';
      inputHash = hashOf([
        String(files.length),
        ...files.map((file) => createHash('sha256').update(file.buffer).digest('hex')),
      ]);

      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        const ocr = await deps.engines.invoice.parseInvoice(file.buffer, file.fileName);
        const total = Number(ocr.totalAmount ?? ocr.amount ?? 0);
        const dateProvided = Boolean(ocr.invoiceDate);
        const expenseDate = ocr.invoiceDate || now().toISOString().slice(0, 10);
        const built = buildItem(
          deps.catalog,
          {
            categoryName: ocr.sellerName || '其他',
            amount: total,
            expenseDate,
            description: ocr.sellerName || '发票报销',
            dateProvided,
          },
          { kind: 'invoice', page: index + 1 },
        );
        items.push(built.item);
        if (built.warning) {
          globalWarnings.push({ ...built.warning, itemIndex: index });
        }
        if (ocr.totalAmount !== undefined && !(total > 0)) {
          globalWarnings.push({
            code: 'OCR_LOW_QUALITY',
            message: '发票金额未识别，请手动填写',
            itemIndex: index,
          });
        }
        if (
          deps.companyTaxId &&
          ocr.buyerTaxId &&
          ocr.buyerTaxId.trim() !== deps.companyTaxId.trim()
        ) {
          globalWarnings.push({
            code: 'INVOICE_BUYER_MISMATCH',
            message: '购方税号与本企业不匹配，可能开错票',
            itemIndex: index,
          });
        }
        if (!invoice) invoice = mapOcrInvoice(ocr, file.fileName);
      }
      engineMeta.ocr = deps.engines.invoice.engine;
    }

    if (items.length === 0) {
      throw new CaptureError(422, 'AI_INVALID_OUTPUT', '识别结果不完整');
    }
    if (items.some((item) => item.categoryId === null || item.amount <= 0)) {
      status = 'partial';
    }

    const result: CaptureResult = {
      runId: '',
      mode: input.mode,
      items,
      titleSuggestion: suggestCaptureTitle(items, now()),
      invoice,
      warnings: globalWarnings,
      engine: engineMeta,
      elapsedMs: Date.now() - startedAt,
    };

    const run = await deps.recordRun({
      userId: input.userId,
      reportId: input.reportId ?? null,
      kind,
      status,
      engine: engineName,
      model,
      latencyMs: result.elapsedMs,
      inputHash,
      errorCode: null,
      result: {
        itemCount: items.length,
        categoryIds: items.map((item) => item.categoryId),
        confidenceAvg:
          items.length === 0
            ? 0
            : Number((items.reduce((sum, item) => sum + item.confidence, 0) / items.length).toFixed(3)),
        warningCodes: [...new Set(globalWarnings.map((warning) => warning.code))],
        invoice: invoice
          ? {
              invoiceNo: invoice.invoiceNo,
              invoiceCode: invoice.invoiceCode,
              totalAmount: invoice.totalAmount,
            }
          : undefined,
      },
    });

    result.runId = run.id;
    return result;
  } catch (error) {
    const mapped = mapCaptureError(error);
    try {
      await deps.recordRun({
        userId: input.userId,
        reportId: input.reportId ?? null,
        kind: kind ?? (input.mode === 'text' ? 'capture_text' : input.mode === 'image' ? 'capture_image' : 'capture_invoice'),
        status: 'failed',
        engine: engineName ?? null,
        model: model ?? null,
        latencyMs: Date.now() - startedAt,
        inputHash: inputHash || null,
        errorCode: mapped.code,
        result: null,
      });
    } catch {
      /* never mask the original error */
    }
    throw mapped;
  }
}

export function mapCaptureError(error: unknown): CaptureError {
  if (error instanceof CaptureError) return error;
  if (error instanceof FillOutputError) {
    if (error.code === 'AI_EMPTY_RESPONSE') {
      return new CaptureError(502, 'AI_EMPTY_RESPONSE', '模型没有返回内容，请重试或换模型');
    }
    return new CaptureError(422, 'AI_INVALID_OUTPUT', '识别结果不完整，请重试');
  }

  const message = error instanceof Error ? error.message : String(error);
  if (/timeout|timed out|ETIMEDOUT|超时/i.test(message)) {
    return new CaptureError(504, 'AI_TIMEOUT', '这次有点慢，请重试或手填');
  }
  return new CaptureError(502, 'AI_FAILED', 'AI 调用失败，请重试或手填');
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/api test -- ai-capture.test.ts
```
Expected: PASS — 7 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/services/ai-capture.ts packages/api/src/__tests__/ai-capture.test.ts
git commit -m "feat(api): add capture orchestrator with confidence and warnings"
```

---

### Task 8: `POST /ai/capture` route

**Files:**
- Modify: `packages/api/src/routes/ai.ts`
- Modify: `.env.example`
- Test: `packages/api/src/__tests__/ai-capture-route.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/api/src/__tests__/ai-capture-route.test.ts`:

```typescript
jest.mock('../services/ai-engines', () => {
  const actual = jest.requireActual('../services/ai-engines');
  return {
    ...actual,
    loadAiConfig: jest.fn(() => ({
      fillEngine: { enabled: true, endpoint: 'http://x', model: 'm', apiKey: '', catalogs: {} },
      visionEngine: { enabled: false, endpoint: '', model: '', apiKey: '', catalogs: {} },
      ocrEngine: {
        enabled: true, provider: 'mineru', mineruEndpoint: 'https://mineru.net',
        mineruToken: 't', mineruTokenSource: 'saved', mineruTokenCleared: false,
        paddleEndpoint: '', visionEndpoint: '', visionModel: '', visionApiKey: '',
      },
    })),
    createFillProvider: jest.fn(() => ({ analyzeText: jest.fn() })),
    createVisionFillProvider: jest.fn(() => null),
    createOCREngine: jest.fn(() => ({ parseInvoice: jest.fn() })),
  };
});

jest.mock('../services/capture-catalog', () => ({
  loadCaptureCatalog: jest.fn(async () => ({
    categories: [{ id: 'c1', name: '交通', isActive: true }],
    aliases: [],
    promptCategories: [{ name: '交通', aliases: [] }],
  })),
}));

jest.mock('../services/ai-capture', () => ({
  ...jest.requireActual('../services/ai-capture'),
  runCapture: jest.fn(),
}));

jest.mock('@sse/db', () => {
  const actual = jest.requireActual('@sse/db');
  return {
    ...actual,
    PgAiRunRepo: jest.fn().mockImplementation(() => ({ record: jest.fn(async () => ({ id: 'run-1' })) })),
  };
});

import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { signToken } from '@sse/auth';
import { aiRoutes } from '../routes/ai';
import { errorHandler } from '../middleware/error';
import { runCapture } from '../services/ai-capture';

const mockedRunCapture = runCapture as jest.Mock;
const token = signToken({ userId: 'u1', role: 'employee', department: 'ops' });
let url: string;
let server: Server;

function listen(app: express.Express): Promise<{ url: string; server: Server }> {
  return new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => {
      const { port } = instance.address() as AddressInfo;
      resolve({ url: `http://127.0.0.1:${port}`, server: instance });
    });
  });
}

beforeAll(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const app = express();
  app.use(express.json());
  app.use('/ai', aiRoutes);
  app.use(errorHandler);
  ({ url, server } = await listen(app));
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  (console.error as jest.Mock).mockRestore();
});

beforeEach(() => {
  jest.clearAllMocks();
  process.env.AI_CAPTURE_V2 = 'true';
  mockedRunCapture.mockResolvedValue({
    runId: 'run-1',
    mode: 'text',
    items: [],
    warnings: [],
    engine: {},
    elapsedMs: 10,
  });
});

describe('POST /ai/capture', () => {
  it('returns 503 when the capture flag is off', async () => {
    process.env.AI_CAPTURE_V2 = 'false';
    const response = await fetch(`${url}/ai/capture`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'text', text: '打车 85' }),
    });
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'AI_CAPTURE_DISABLED' } });
  });

  it('runs a text capture for the authenticated user', async () => {
    const response = await fetch(`${url}/ai/capture`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'text', text: '打车 85' }),
    });

    expect(response.status).toBe(200);
    expect(mockedRunCapture).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', mode: 'text', text: '打车 85' }),
      expect.anything(),
    );
  });

  it('rejects a capture without input', async () => {
    const response = await fetch(`${url}/ai/capture`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'text' }),
    });
    expect(response.status).toBe(400);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/api test -- ai-capture-route.test.ts
```
Expected: FAIL — 404.

- [ ] **Step 3: Implement the route**

In `packages/api/src/routes/ai.ts`:

Add imports:
```typescript
import { createVisionFillProvider } from '../services/ai-engines';
import { loadCaptureCatalog } from '../services/capture-catalog';
import { CaptureError, runCapture } from '../services/ai-capture';
import { createRateLimiter } from '../middleware/rate-limit';
import { PgAiRunRepo } from '@sse/db';
```

Add after `uploadMemory`:

```typescript
const captureUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 20 },
});

const captureRateLimiter = createRateLimiter({
  scope: 'ai-capture',
  limit: 20,
  windowMs: 60 * 60 * 1000,
  keyGenerator: (req) => req.user?.userId || req.ip || 'unknown',
});

function handleCaptureUploadError(
  err: any,
  _req: Request,
  _res: Response,
  next: NextFunction,
): void {
  if (err?.code === 'LIMIT_FILE_SIZE' || err?.code === 'LIMIT_FILE_COUNT') {
    next(new AppError(413, 'CAPTURE_TOO_LARGE', '文件太大或数量过多'));
    return;
  }
  next(err);
}

function isImageFile(file: Express.Multer.File): boolean {
  return /^image\//.test(file.mimetype) || /\.(png|jpe?g|webp|gif)$/i.test(file.originalname);
}

function isInvoiceFile(file: Express.Multer.File): boolean {
  return /\.(pdf|ofd)$/i.test(file.originalname);
}
```

Add the route after `GET /status` (before `POST /parse`):

```typescript
router.post(
  '/capture',
  captureRateLimiter,
  captureUpload.any(),
  handleCaptureUploadError,
  asyncWrap(async (req, res) => {
    if (process.env.AI_CAPTURE_V2 !== 'true') {
      throw new AppError(503, 'AI_CAPTURE_DISABLED', 'AI 采集功能尚未启用');
    }

    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const requestedMode = typeof req.body?.mode === 'string' ? req.body.mode : '';
    const mode =
      requestedMode === 'text' || requestedMode === 'image' || requestedMode === 'invoice'
        ? requestedMode
        : files.some(isImageFile)
          ? 'image'
          : files.length > 0
            ? 'invoice'
            : 'text';

    const input = {
      userId: req.user!.userId,
      mode,
      text: typeof req.body?.text === 'string' ? req.body.text : undefined,
      imageBase64: typeof req.body?.image === 'string' ? req.body.image : undefined,
      imageMimeType: files[0]?.mimetype,
      invoiceFiles: [] as Array<{ buffer: Buffer; fileName: string }>,
    } as Parameters<typeof runCapture>[0];

    if (mode === 'text') {
      if (!input.text?.trim()) throw new AppError(400, 'INVALID_PARAMS', '请输入要识别的文字');
    } else if (mode === 'image') {
      const imageFile = files.find(isImageFile);
      if (files.some((file) => !isImageFile(file))) {
        throw new AppError(400, 'INVALID_PARAMS', '截图识别仅支持图片文件');
      }
      if (!imageFile && !input.imageBase64) {
        throw new AppError(400, 'INVALID_PARAMS', '请上传或粘贴图片');
      }
      if (imageFile) {
        input.imageBase64 = imageFile.buffer.toString('base64');
        input.imageMimeType = imageFile.mimetype;
      }
    } else {
      const invoiceFiles = files.filter(isInvoiceFile);
      if (invoiceFiles.length === 0) {
        throw new AppError(400, 'INVALID_PARAMS', '请上传 PDF 或 OFD 发票');
      }
      if (invoiceFiles.length !== files.length) {
        throw new AppError(400, 'INVALID_PARAMS', '仅支持 PDF 或 OFD 发票');
      }
      if (files.length > 20) {
        throw new AppError(413, 'CAPTURE_TOO_LARGE', '一次最多上传 20 张发票');
      }
      input.invoiceFiles = invoiceFiles.map((file) => ({
        buffer: file.buffer,
        fileName: file.originalname,
      }));
    }

    const config = loadAiConfig();
    const fillProvider = createFillProvider(config);
    const visionProvider = createVisionFillProvider(config);
    const ocrEngine = createOCREngine(config);

    const engines = {
      fill: fillProvider
        ? {
            model: config.fillEngine.model,
            analyzeText: (text: string, prompt: string) => fillProvider.analyzeText(text, prompt),
          }
        : undefined,
      vision: visionProvider
        ? {
            model: config.visionEngine.model,
            analyzeImage: (base64: string, prompt: string, mimeType: string) =>
              visionProvider.analyzeImage(base64, prompt, mimeType),
          }
        : undefined,
      invoice: ocrEngine
        ? {
            engine: config.ocrEngine.provider,
            parseInvoice: (buffer: Buffer, fileName: string) =>
              ocrEngine.parseInvoice(buffer, fileName),
          }
        : undefined,
    };

    const runRepo = new PgAiRunRepo();
    try {
      const result = await runCapture(input, {
        catalog: await loadCaptureCatalog(),
        engines,
        recordRun: (runInput) => runRepo.record(runInput),
        companyTaxId: process.env.COMPANY_TAX_ID,
      });
      res.json(result);
    } catch (error) {
      if (error instanceof CaptureError) {
        throw new AppError(error.status, error.code, error.message);
      }
      throw error;
    }
  }),
);
```

- [ ] **Step 4: Document the flags**

Append to `.env.example`:

```dotenv

# --- AI capture (Stage B1) ---
# Master switch for POST /ai/capture. Default off.
AI_CAPTURE_V2=false
# Optional: warn when an invoice buyer tax id does not match the company.
COMPANY_TAX_ID=
```

- [ ] **Step 5: Run the test and the full API suite**

Run:
```bash
pnpm --filter @sse/api test -- ai-capture-route.test.ts
pnpm --filter @sse/api test
pnpm --filter @sse/api build
```
Expected: route test passes; full suite passes; build succeeds.

- [ ] **Step 6: Commit**

```bash
git add packages/api/src/routes/ai.ts .env.example packages/api/src/__tests__/ai-capture-route.test.ts
git commit -m "feat(api): add gated POST /ai/capture"
```

---

### Task 9: Web capture API client and types

**Files:**
- Create: `packages/web/src/types/ai-capture.ts`
- Create: `packages/web/src/api/ai-capture.ts`

- [ ] **Step 1: Add local web types**

Create `packages/web/src/types/ai-capture.ts`:

```typescript
export type CaptureMode = 'text' | 'image' | 'invoice'

export interface CaptureItem {
  categoryId: string | null
  categoryName: string
  amount: number
  expenseDate: string
  description: string
  confidence: number
  source?: { kind: CaptureMode; text?: string; page?: number }
  warnings: string[]
}

export interface CaptureWarning {
  code: string
  message: string
  itemIndex?: number
}

export interface CaptureInvoice {
  invoiceNo?: string
  invoiceCode?: string
  checkCode?: string
  buyerTaxId?: string
  invoiceType?: string
  totalAmount?: number
  sellerName?: string
  buyerName?: string
  invoiceDate?: string
  fileName?: string
}

export interface CaptureResult {
  runId: string
  mode: CaptureMode
  items: CaptureItem[]
  titleSuggestion?: string
  invoice?: CaptureInvoice
  warnings: CaptureWarning[]
  engine: { fill?: string; vision?: string; ocr?: string }
  elapsedMs: number
}
```

- [ ] **Step 2: Add the client**

Create `packages/web/src/api/ai-capture.ts`:

```typescript
import api from './index'
import type { CaptureMode, CaptureResult } from '../types/ai-capture'

const CAPTURE_TIMEOUT = 120000

export async function captureText(text: string): Promise<CaptureResult> {
  const { data } = await api.post<CaptureResult>(
    '/ai/capture',
    { mode: 'text', text },
    { timeout: CAPTURE_TIMEOUT },
  )
  return data
}

export async function captureImage(file: File): Promise<CaptureResult> {
  const body = new FormData()
  body.append('mode', 'image')
  body.append('files', file)
  const { data } = await api.post<CaptureResult>('/ai/capture', body, {
    timeout: CAPTURE_TIMEOUT,
  })
  return data
}

export async function captureInvoices(files: File[]): Promise<CaptureResult> {
  const body = new FormData()
  body.append('mode', 'invoice')
  for (const file of files) body.append('files', file)
  const { data } = await api.post<CaptureResult>('/ai/capture', body, {
    timeout: CAPTURE_TIMEOUT,
  })
  return data
}

export function captureByMode(mode: CaptureMode) {
  return mode === 'text' ? captureText : mode === 'image' ? captureImage : captureInvoices
}
```

- [ ] **Step 3: Build the web package**

Run:
```bash
pnpm --filter @sse/web build
```
Expected: build succeeds.

- [ ] **Step 4: Commit**

```bash
git add packages/web/src/types/ai-capture.ts packages/web/src/api/ai-capture.ts
git commit -m "feat(web): add capture API client"
```

---

### Task 10: `ConfidenceChip` and `CaptureReviewSheet`

**Files:**
- Create: `packages/web/src/components/ConfidenceChip.vue`
- Create: `packages/web/src/components/CaptureReviewSheet.vue`
- Test: `packages/web/src/__tests__/capture-review-sheet.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/web/src/__tests__/capture-review-sheet.test.ts`:

```typescript
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import CaptureReviewSheet from '@/components/CaptureReviewSheet.vue'
import type { CaptureResult } from '@/types/ai-capture'

const categories = [
  { id: 'c1', name: '交通' },
  { id: 'c2', name: '住宿' },
]

function result(overrides: Partial<CaptureResult> = {}): CaptureResult {
  return {
    runId: 'run-1',
    mode: 'text',
    items: [
      {
        categoryId: 'c1',
        categoryName: '交通',
        amount: 85,
        expenseDate: '2026-11-29',
        description: '打车去机场',
        confidence: 0.95,
        source: { kind: 'text', text: '打车 85' },
        warnings: [],
      },
    ],
    titleSuggestion: '11月打车去机场',
    warnings: [],
    engine: { fill: 'qwen2.5:7b' },
    elapsedMs: 820,
    ...overrides,
  }
}

describe('CaptureReviewSheet', () => {
  it('renders editable rows and emits apply', async () => {
    const wrapper = mount(CaptureReviewSheet, {
      props: { open: true, result: result(), categories },
    })

    expect(wrapper.text()).toContain('打车去机场')
    expect(wrapper.text()).toContain('高')

    await wrapper.find('[data-test="capture-apply"]').trigger('click')
    expect(wrapper.emitted('apply')?.[0]?.[0]).toEqual({
      title: '11月打车去机场',
      items: [
        {
          categoryId: 'c1',
          amount: 85,
          expenseDate: '2026-11-29',
          description: '打车去机场',
        },
      ],
    })
  })

  it('disables apply when the category is unknown', () => {
    const unknown = result()
    unknown.items[0].categoryId = null
    unknown.items[0].categoryName = '其他'
    unknown.items[0].warnings = ['CATEGORY_UNKNOWN']

    const wrapper = mount(CaptureReviewSheet, {
      props: { open: true, result: unknown, categories },
    })

    const button = wrapper.find('[data-test="capture-apply"]')
    expect(button.attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-test="capture-unknown"]').exists()).toBe(true)
  })

  it('emits cancel without touching the form', async () => {
    const wrapper = mount(CaptureReviewSheet, {
      props: { open: true, result: result(), categories },
    })
    await wrapper.find('[data-test="capture-cancel"]').trigger('click')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/web test -- capture-review-sheet.test.ts
```
Expected: FAIL with missing component.

- [ ] **Step 3: Create `ConfidenceChip.vue`**

Create `packages/web/src/components/ConfidenceChip.vue`:

```vue
<template>
  <span class="confidence-chip" :class="`confidence-${level}`" :title="tooltip">
    {{ label }}
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ confidence: number }>()

const level = computed(() => {
  if (props.confidence >= 0.8) return 'high'
  if (props.confidence >= 0.5) return 'medium'
  return 'low'
})

const label = computed(() => ({ high: '高', medium: '中', low: '低' })[level.value])

const tooltip = computed(() => `置信度：${label.value}（${Math.round(props.confidence * 100)}%）`)
</script>

<style scoped>
.confidence-chip {
  display: inline-block;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 0.72rem;
  white-space: nowrap;
}
.confidence-high { background: #e6f4ea; color: #2f7d4f; }
.confidence-medium { background: #fdf1d6; color: #9a6a08; }
.confidence-low { background: #fde8e4; color: #a33a26; }
</style>
```

- [ ] **Step 4: Create `CaptureReviewSheet.vue`**

Create `packages/web/src/components/CaptureReviewSheet.vue`:

```vue
<template>
  <div v-if="open" class="capture-sheet-overlay" data-testid="capture-review-sheet" @click.self="$emit('cancel')">
    <section class="capture-sheet" role="dialog" aria-modal="true" aria-labelledby="capture-sheet-title">
      <header class="capture-sheet-header">
        <div>
          <h3 id="capture-sheet-title" class="font-heading">AI 识别结果</h3>
          <p class="capture-sheet-meta">
            {{ rows.length }} 条 · {{ warningCount }} 个提醒
          </p>
        </div>
        <button type="button" class="capture-close" aria-label="关闭" @click="$emit('cancel')">×</button>
      </header>

      <p v-if="result?.items[0]?.source?.text" class="capture-source">
        原文：{{ result.items[0].source.text }}
      </p>

      <ul class="capture-rows">
        <li v-for="(row, index) in rows" :key="index" class="capture-row">
          <div class="capture-row-main">
            <span class="capture-index">#{{ index + 1 }}</span>
            <select v-model="row.categoryId" class="capture-select">
              <option value="">请选择类别</option>
              <option v-for="category in categories" :key="category.id" :value="category.id">
                {{ category.name }}
              </option>
            </select>
            <input v-model.number="row.amount" type="number" min="0" step="0.01" class="capture-amount" />
            <input v-model="row.expenseDate" type="date" class="capture-date" />
            <input v-model="row.description" type="text" class="capture-description" placeholder="说明" />
          </div>
          <div class="capture-row-meta">
            <ConfidenceChip :confidence="result?.items[index]?.confidence ?? 0.5" />
            <span v-if="result?.items[index]?.source?.kind" class="capture-origin">
              来源：{{ originText(result!.items[index]) }}
            </span>
            <span v-if="isUnknown(index)" class="capture-unknown" data-test="capture-unknown">
              类别未识别，请选择
            </span>
          </div>
        </li>
      </ul>

      <label class="capture-title-field">
        <span>标题</span>
        <input v-model="title" type="text" placeholder="未命名报销" />
      </label>

      <footer class="capture-actions">
        <button type="button" class="btn-secondary" data-test="capture-cancel" @click="$emit('cancel')">取消</button>
        <button
          type="button"
          class="btn-primary"
          data-test="capture-apply"
          :disabled="!canApply"
          @click="apply"
        >全部填入 →</button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ConfidenceChip from './ConfidenceChip.vue'
import type { CaptureItem, CaptureResult } from '../types/ai-capture'

const props = defineProps<{
  open: boolean
  result: CaptureResult | null
  categories: Array<{ id: string; name: string }>
}>()

const emit = defineEmits<{
  apply: [payload: {
    title: string
    items: Array<{ categoryId: string; amount: number; expenseDate: string; description: string }>
  }]
  cancel: []
}>()

interface Row {
  categoryId: string
  amount: number
  expenseDate: string
  description: string
}

const rows = ref<Row[]>([])
const title = ref('')

function resetFromResult() {
  const result = props.result
  title.value = result?.titleSuggestion || ''
  rows.value = (result?.items ?? []).map((item: CaptureItem) => ({
    categoryId: item.categoryId || '',
    amount: item.amount,
    expenseDate: item.expenseDate,
    description: item.description,
  }))
}

watch(
  () => [props.open, props.result] as const,
  () => {
    if (props.open) resetFromResult()
  },
  { immediate: true },
)

const warningCount = computed(() => props.result?.warnings.length ?? 0)
const canApply = computed(() =>
  rows.value.length > 0
  && rows.value.every((row) => !!row.categoryId && row.amount > 0 && !!row.expenseDate),
)

function isUnknown(index: number): boolean {
  return props.result?.items[index]?.categoryId == null
}

function originText(item: CaptureItem): string {
  if (item.source?.kind === 'invoice') return `发票第 ${item.source.page ?? 1} 页`
  if (item.source?.kind === 'image') return '截图'
  return item.source?.text ? `原文“${item.source.text}”` : '文字'
}

function apply() {
  if (!canApply.value) return
  emit('apply', {
    title: title.value.trim(),
    items: rows.value.map((row) => ({
      categoryId: row.categoryId,
      amount: row.amount,
      expenseDate: row.expenseDate,
      description: row.description,
    })),
  })
}
</script>

<style scoped>
.capture-sheet-overlay {
  position: fixed;
  inset: 0;
  background: rgba(28, 22, 18, 0.4);
  display: flex;
  justify-content: flex-end;
  z-index: 60;
}
.capture-sheet {
  width: min(560px, 100%);
  height: 100%;
  overflow-y: auto;
  background: #fffdf9;
  padding: 1.1rem 1.2rem 1.4rem;
  box-shadow: -12px 0 40px rgba(60, 40, 20, 0.2);
}
.capture-sheet-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
}
.capture-sheet-header h3 { margin: 0; font-size: 1.05rem; }
.capture-sheet-meta { margin: 0.2rem 0 0; color: #8a7f75; font-size: 0.78rem; }
.capture-close {
  border: none; background: transparent; font-size: 1.5rem; line-height: 1; cursor: pointer; color: #9a8f85;
}
.capture-source {
  margin: 0.7rem 0;
  padding: 0.6rem 0.7rem;
  background: #f7f1e9;
  border-radius: 8px;
  font-size: 0.82rem;
  color: #5f554c;
}
.capture-rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.7rem; }
.capture-row { border: 1px solid #f0e6da; border-radius: 10px; padding: 0.6rem 0.7rem; }
.capture-row-main {
  display: grid;
  grid-template-columns: auto 1.1fr 0.8fr 1fr 1.4fr;
  gap: 0.4rem;
  align-items: center;
}
.capture-index { font-size: 0.78rem; color: #9a8f85; }
.capture-select, .capture-amount, .capture-date, .capture-description {
  width: 100%; min-width: 0; font-size: 0.82rem;
}
.capture-row-meta {
  display: flex; align-items: center; gap: 0.5rem; margin-top: 0.35rem; flex-wrap: wrap;
  font-size: 0.75rem; color: #8a7f75;
}
.capture-unknown { color: #a33a26; }
.capture-title-field { display: flex; align-items: center; gap: 0.6rem; margin: 1rem 0; font-size: 0.82rem; }
.capture-title-field input { flex: 1; }
.capture-actions { display: flex; justify-content: flex-end; gap: 0.6rem; }
@media (max-width: 640px) {
  .capture-sheet { width: 100%; }
  .capture-row-main { grid-template-columns: 1fr 1fr; }
  .capture-index { display: none; }
}
</style>
```

- [ ] **Step 5: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/web test -- capture-review-sheet.test.ts
```
Expected: PASS — 3 tests.

- [ ] **Step 6: Commit**

```bash
git add packages/web/src/components/ConfidenceChip.vue packages/web/src/components/CaptureReviewSheet.vue packages/web/src/__tests__/capture-review-sheet.test.ts
git commit -m "feat(web): add capture review sheet"
```

---

### Task 11: `CaptureWorkbench`

**Files:**
- Create: `packages/web/src/components/CaptureWorkbench.vue`
- Test: `packages/web/src/__tests__/capture-workbench.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/web/src/__tests__/capture-workbench.test.ts`:

```typescript
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'

const mocks = vi.hoisted(() => ({
  captureText: vi.fn(),
  captureImage: vi.fn(),
  captureInvoices: vi.fn(),
}))

vi.mock('@/api/ai-capture', () => mocks)

vi.mock('@/api/index', () => ({
  default: {
    get: vi.fn(async () => ({ data: null })),
    post: vi.fn(),
  },
}))

import CaptureWorkbench from '@/components/CaptureWorkbench.vue'

const features = {
  captureText: true,
  captureImage: true,
  captureInvoice: true,
  assistant: false,
}

const captureResult = {
  runId: 'run-1',
  mode: 'text',
  items: [],
  warnings: [],
  engine: {},
  elapsedMs: 10,
}

beforeEach(() => {
  mocks.captureText.mockReset()
  mocks.captureImage.mockReset()
  mocks.captureInvoices.mockReset()
  mocks.captureText.mockResolvedValue(captureResult)
})

describe('CaptureWorkbench', () => {
  it('submits text and emits the capture result', async () => {
    const wrapper = mount(CaptureWorkbench, {
      props: { features },
      global: { plugins: [createPinia()] },
    })

    await wrapper.find('textarea').setValue('打车 85')
    await wrapper.find('[data-test="capture-submit"]').trigger('click')
    await flushPromises()

    expect(mocks.captureText).toHaveBeenCalledWith('打车 85')
    expect(wrapper.emitted('result')?.[0]?.[0]).toEqual(captureResult)
  })

  it('does not call the API when the entry is disabled', async () => {
    const wrapper = mount(CaptureWorkbench, {
      props: {
        features: { ...features, captureText: false },
      },
      global: { plugins: [createPinia()] },
    })

    await wrapper.find('[data-test="capture-mode-text"]').trigger('click')
    await wrapper.find('textarea').setValue('打车 85')
    await wrapper.find('[data-test="capture-submit"]').trigger('click')
    await flushPromises()

    expect(mocks.captureText).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="ai-setup-guide"]').exists()).toBe(true)
  })

  it('shows an inline error when capture fails', async () => {
    mocks.captureText.mockRejectedValue({
      response: { data: { error: { code: 'AI_TIMEOUT', message: '这次有点慢' } } },
    })
    const wrapper = mount(CaptureWorkbench, {
      props: { features },
      global: { plugins: [createPinia()] },
    })

    await wrapper.find('textarea').setValue('打车 85')
    await wrapper.find('[data-test="capture-submit"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('这次有点慢')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run:
```bash
pnpm --filter @sse/web test -- capture-workbench.test.ts
```
Expected: FAIL with missing component.

- [ ] **Step 3: Create `CaptureWorkbench.vue`**

Create `packages/web/src/components/CaptureWorkbench.vue`:

```vue
<template>
  <div class="capture-workbench">
    <div class="capture-head">
      <h3 class="font-heading">怎么记这一笔？</h3>
      <AiStatusBadge />
    </div>

    <div class="capture-modes">
      <button
        v-for="entry in entries"
        :key="entry.mode"
        type="button"
        class="capture-mode"
        :class="{ active: mode === entry.mode, disabled: !featureOn(entry.feature) }"
        :data-test="`capture-mode-${entry.mode}`"
        @click="selectMode(entry)"
      >
        <span class="capture-mode-icon">{{ entry.icon }}</span>
        <span>{{ entry.label }}</span>
      </button>
    </div>

    <div v-if="mode === 'text'" class="capture-input">
      <textarea
        v-model="text"
        rows="3"
        placeholder="例：昨天打车 85，酒店两晚 600"
      ></textarea>
    </div>

    <div v-else-if="mode === 'image'" class="capture-input">
      <label class="capture-file">
        <input type="file" accept="image/*" style="display:none" @change="onImage" />
        <span>{{ imageFile ? imageFile.name : '选择图片或截图' }}</span>
      </label>
    </div>

    <div v-else class="capture-input">
      <label class="capture-file">
        <input
          type="file"
          accept=".pdf,.ofd"
          multiple
          style="display:none"
          @change="onInvoices"
        />
        <span>{{ invoiceLabel }}</span>
      </label>
      <p class="capture-hint">一次最多 20 张，单张 ≤ 20MB</p>
    </div>

    <div class="capture-footer">
      <span class="capture-hint">识别结果会先进入确认单，不会直接改表单。</span>
      <button
        type="button"
        class="btn-ai"
        data-test="capture-submit"
        :disabled="loading || !canSubmit"
        @click="submit"
      >
        {{ loading ? '识别中…' : 'AI 识别' }}
      </button>
    </div>

    <div v-if="error" class="capture-error" role="alert">{{ error }}</div>

    <AiSetupGuide :open="guideOpen" :status="aiStore.status" @close="guideOpen = false" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import AiStatusBadge from './AiStatusBadge.vue'
import AiSetupGuide from './AiSetupGuide.vue'
import { useAiStore } from '../stores/ai'
import { isAiFeatureEnabled, type AiFeature, type AiStatus } from '../utils/ai-status'
import { captureImage, captureInvoices, captureText } from '../api/ai-capture'
import type { CaptureMode, CaptureResult } from '../types/ai-capture'

const props = defineProps<{ features?: AiStatus['features'] | null }>()
const emit = defineEmits<{ result: [CaptureResult] }>()

const aiStore = useAiStore()
const mode = ref<CaptureMode>('text')
const text = ref('')
const imageFile = ref<File | null>(null)
const invoiceFiles = ref<File[]>([])
const loading = ref(false)
const error = ref('')
const guideOpen = ref(false)

const entries: Array<{ mode: CaptureMode; label: string; icon: string; feature: AiFeature }> = [
  { mode: 'text', label: '说一句', icon: '💬', feature: 'captureText' },
  { mode: 'image', label: '贴张图', icon: '📷', feature: 'captureImage' },
  { mode: 'invoice', label: '传发票', icon: '🧾', feature: 'captureInvoice' },
]

const activeFeatures = computed<AiStatus['features'] | null>(
  () => props.features ?? aiStore.status?.features ?? null,
)

function featureOn(feature: AiFeature): boolean {
  if (!activeFeatures.value) return true
  return isAiFeatureEnabled({ features: activeFeatures.value } as AiStatus, feature)
}

function selectMode(entry: (typeof entries)[number]) {
  if (!featureOn(entry.feature)) {
    guideOpen.value = true
    return
  }
  mode.value = entry.mode
  error.value = ''
}

const invoiceLabel = computed(() =>
  invoiceFiles.value.length > 0
    ? `已选择 ${invoiceFiles.value.length} 张发票`
    : '选择 PDF / OFD 发票（可多选）',
)

function onImage(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  imageFile.value = file ?? null
}

function onInvoices(event: Event) {
  invoiceFiles.value = Array.from((event.target as HTMLInputElement).files ?? [])
}

const canSubmit = computed(() => {
  if (mode.value === 'text') return text.value.trim().length > 0
  if (mode.value === 'image') return !!imageFile.value
  return invoiceFiles.value.length > 0
})

function failureMessage(cause: any): string {
  const message = cause?.response?.data?.error?.message
  return typeof message === 'string' && message.trim() ? message : 'AI 识别失败，请重试或手填'
}

async function submit() {
  if (!canSubmit.value || loading.value) return
  const current = entries.find((entry) => entry.mode === mode.value)
  if (current && !featureOn(current.feature)) {
    guideOpen.value = true
    return
  }
  error.value = ''
  loading.value = true
  try {
    const result =
      mode.value === 'text'
        ? await captureText(text.value.trim())
        : mode.value === 'image'
          ? await captureImage(imageFile.value as File)
          : await captureInvoices(invoiceFiles.value)
    emit('result', result)
    if (mode.value !== 'text') {
      imageFile.value = null
      invoiceFiles.value = []
    }
  } catch (cause: any) {
    error.value = failureMessage(cause)
    if (cause?.response?.status === 503) {
      void aiStore.refresh(true)
      guideOpen.value = true
    }
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.capture-workbench {
  background: #fffdf9;
  border: 1px solid #f0e6da;
  border-radius: 14px;
  padding: 1rem 1.1rem 1.1rem;
  box-shadow: var(--shadow-sm, 0 2px 8px rgba(60, 40, 20, 0.06));
}
.capture-head { display: flex; align-items: center; justify-content: space-between; gap: 0.6rem; }
.capture-head h3 { margin: 0; font-size: 1rem; }
.capture-modes { display: flex; gap: 0.5rem; margin: 0.8rem 0; flex-wrap: wrap; }
.capture-mode {
  display: inline-flex; align-items: center; gap: 0.35rem;
  padding: 0.45rem 0.85rem;
  border: 1px solid #eadfd2;
  border-radius: 999px;
  background: #fff;
  cursor: pointer;
  font-size: 0.85rem;
}
.capture-mode.active { border-color: #b8875a; background: #f8efe4; }
.capture-mode.disabled { opacity: 0.5; }
.capture-mode-icon { font-size: 1rem; }
.capture-input textarea {
  width: 100%; resize: vertical; font-size: 0.88rem;
  border-radius: 9px; border: 1px solid #e6dccf; padding: 0.6rem 0.7rem;
}
.capture-file {
  display: flex; align-items: center; justify-content: center;
  min-height: 86px;
  border: 1px dashed #d8c8b6;
  border-radius: 10px;
  cursor: pointer;
  color: #7a6f65;
  font-size: 0.85rem;
  padding: 0.8rem;
}
.capture-footer {
  display: flex; align-items: center; justify-content: space-between; gap: 0.8rem;
  margin-top: 0.8rem; flex-wrap: wrap;
}
.capture-hint { margin: 0.3rem 0 0; font-size: 0.75rem; color: #8a7f75; }
.capture-error {
  margin-top: 0.6rem; padding: 0.5rem 0.7rem;
  background: #fde8e4; color: #a33a26; border-radius: 8px; font-size: 0.8rem;
}
@media (max-width: 640px) {
  .capture-mode { flex: 1 1 30%; justify-content: center; }
}
</style>
```

- [ ] **Step 4: Run the test to verify it passes**

Run:
```bash
pnpm --filter @sse/web test -- capture-workbench.test.ts
```
Expected: PASS — 3 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/CaptureWorkbench.vue packages/web/src/__tests__/capture-workbench.test.ts
git commit -m "feat(web): add capture workbench"
```

---

### Task 12: Integrate into `ExpenseForm` behind `VITE_AI_CAPTURE_V2`

**Files:**
- Modify: `packages/web/src/pages/ExpenseForm.vue`

- [ ] **Step 1: Add the new components/state**

In `packages/web/src/pages/ExpenseForm.vue`, add imports after the existing AI imports:

```typescript
import CaptureWorkbench from '../components/CaptureWorkbench.vue'
import CaptureReviewSheet from '../components/CaptureReviewSheet.vue'
import type { CaptureResult } from '../types/ai-capture'
```

Add state near the existing `showAI` refs:

```typescript
const captureV2 = import.meta.env.VITE_AI_CAPTURE_V2 === 'true'
const captureResult = ref<CaptureResult | null>(null)
const captureSheetOpen = ref(false)
```

Add handlers after `aiFeatureOn`:

```typescript
function onCaptureResult(result: CaptureResult) {
  captureResult.value = result
  captureSheetOpen.value = true
}

function applyCaptureResult(payload: {
  title: string
  items: Array<{ categoryId: string; amount: number; expenseDate: string; description: string }>
}) {
  if (!form.title.trim() && payload.title.trim()) form.title = payload.title.trim()
  form.items = payload.items.map((item) => ({ ...item }))
  captureSheetOpen.value = false
  captureResult.value = null
}

function cancelCaptureResult() {
  captureSheetOpen.value = false
  captureResult.value = null
}
```

- [ ] **Step 2: Render the workbench and review sheet**

Immediately after the draft notice block (after line 16 `</div>`), insert:

```html
      <CaptureWorkbench
        v-if="captureV2"
        :features="aiStore.status?.features ?? null"
        @result="onCaptureResult"
      />
```

Change the existing AI card opening tag from:

```html
      <div class="card ai-card">
```
to:
```html
      <div v-if="!captureV2" class="card ai-card">
```

At the end of the root `.expense-form-page` container, before its closing `</div>`, add:

```html
    <CaptureReviewSheet
      :open="captureSheetOpen"
      :result="captureResult"
      :categories="categories"
      @apply="applyCaptureResult"
      @cancel="cancelCaptureResult"
    />
```

- [ ] **Step 3: Document the flag**

Append to `.env.example` (repo root):

```dotenv

# --- Web capture workbench (Stage B1) ---
# When true, the new CaptureWorkbench replaces the legacy AI card.
VITE_AI_CAPTURE_V2=false
```

- [ ] **Step 4: Build and test the web package**

Run:
```bash
pnpm --filter @sse/web build
pnpm --filter @sse/web test
```
Expected: build succeeds; all existing web tests plus the new capture tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/pages/ExpenseForm.vue .env.example
git commit -m "feat(web): integrate capture workbench behind VITE_AI_CAPTURE_V2"
```

---

## Self-Review

**Spec coverage (Stage B1):**
- `POST /ai/capture` text/image/invoice → Tasks 7–8.
- Dynamic categories from DB + aliases, never a hardcoded UUID → Tasks 3, 5, 6.
- Confidence heuristic, source, warnings, title suggestion → Task 7.
- Invoice code / check code / buyer tax id / line items → Task 4.
- `CaptureWorkbench` + `CaptureReviewSheet` + `ConfidenceChip` → Tasks 10–11.
- Cancel leaves the form unchanged; apply is all-or-nothing → Tasks 10, 12.
- Unknown category highlighted and blocks apply → Task 10.
- `ai_runs` persistence without raw text → Task 7 (result contains only counts/ids/confidence/warning codes).
- Existing `/ai/parse` and `/ai/parse-invoice` remain unchanged for compatibility → not modified.
- Per-user rate limit 20/hour and flag `AI_CAPTURE_V2` → Task 8.
- Buyer tax id mismatch warning → Task 7.

**Placeholder scan:** No `TBD`/`TODO`; every code step is complete.

**Type consistency:** `CaptureResult`/`CaptureItem` are defined once in shared (API) and mirrored in `packages/web/src/types/ai-capture.ts` because the Web package does not depend on `@sse/shared`. Both use the same field names and `CaptureMode` values.

**Known boundaries:**
- Invoice files selected in the workbench pre-fill the draft but are **not** auto-attached to the saved report; users still attach invoices through the existing form upload path. This keeps B1 from changing the report-save/storage flow.
- Image capture over JSON is not used by the Web client; images go through multipart so the 20 MB limit applies. JSON base64 remains supported for API clients up to the global 10 MB body limit.
- `ai_capture` does not write `ai_feedback`; the review sheet only applies edits. Feedback is sent by a later UI (Stage C) through `POST /ai/runs/:id/feedback`.
