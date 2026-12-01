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
