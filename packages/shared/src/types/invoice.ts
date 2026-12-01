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
