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
