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
