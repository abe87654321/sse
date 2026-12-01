export interface ExpectedTextItem {
  category: string;
  acceptableCategories?: string[];
  amount: number;
  date: string;
  descriptionContains?: string;
}

export interface TextEvalCase {
  id: string;
  input: string;
  expected: ExpectedTextItem[];
}

export interface ExpectedInvoice {
  invoiceNo?: string;
  invoiceCode?: string;
  buyerTaxId?: string;
  totalAmount?: number;
  invoiceDate?: string;
  sellerName?: string;
}

export interface InvoiceEvalCase {
  id: string;
  file: string;
  expected: ExpectedInvoice;
}

export interface DuplicatePair {
  a: string;
  b: string;
}

export interface FieldAccuracy {
  correct: number;
  total: number;
  accuracy: number;
}

export interface TextCaseScore {
  caseId: string;
  amount: boolean;
  date: boolean;
  categoryTop1: boolean;
  categoryTop3: boolean;
  countMatched: boolean;
}

export interface InvoiceCaseScore {
  caseId: string;
  invoiceNo: boolean;
  invoiceCode: boolean;
  buyerTaxId: boolean;
  amount: boolean;
  date: boolean;
  sellerName: boolean;
}

export interface EvalFailure {
  caseId: string;
  fields: string[];
}

export interface EvalReport {
  mode: 'text' | 'invoice';
  datasetVersion: string;
  generatedAt: string;
  caseCount: number;
  latencyMs: { avg: number; p95: number };
  metrics: Record<string, FieldAccuracy>;
  failures: EvalFailure[];
  thresholds: Record<string, number>;
  passed: boolean;
}

export interface Prediction {
  latencyMs: number;
  value: unknown;
  error?: string;
}

export interface ImageAnalysisItem {
  categoryName: string;
  amount: number;
  expenseDate: string;
  description: string;
}
