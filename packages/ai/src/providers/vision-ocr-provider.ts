import type { OcrLineItem, OcrResult } from '@sse/shared';
import type { IInvoiceOCRProvider } from '../ports/iocr-provider';
import type { IAIProvider } from '../ports/iai-provider';
import { buildInvoicePrompt } from '../prompts';
import { prepareOcrImage } from '../services/document-image';

export class VisionOCRProvider implements IInvoiceOCRProvider {
  constructor(private provider: IAIProvider) {}

  async parseInvoice(fileBuffer: Buffer, fileName: string): Promise<OcrResult> {
    // 视觉模型只吃图片：PDF 必须先渲染，否则模型会拿到无法解码的字节
    const image = await prepareOcrImage(fileBuffer, fileName);
    if (!image) {
      throw new Error('无法转换为图片，仅支持 PDF、PNG、JPG 格式的附件');
    }

    const base64 = image.buffer.toString('base64');
    const prompt = buildInvoicePrompt();
    const result = await this.provider.analyzeImage(base64, prompt, image.mimeType);

    try {
      const jsonMatch = result.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return { ...mapModelFields(JSON.parse(jsonMatch[0])), status: 'verified' };
      }
    } catch { /* fall through */ }

    return { status: 'unverified' };
  }
}

/** 模型按提示词返回 snake_case，这里映射成 OcrResult 的 camelCase 字段 */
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
    .map((item: any): { name?: string; amount?: number; taxRate?: number; quantity?: number } => ({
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

function pickString(...values: any[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function pickNumber(...values: any[]): number | undefined {
  for (const value of values) {
    if (value === undefined || value === null || value === '') continue;
    const normalized = typeof value === 'string' ? value.replace(/[,\s]/g, '') : value;
    const number = Number(normalized);
    if (Number.isFinite(number)) return number;
  }
  return undefined;
}
