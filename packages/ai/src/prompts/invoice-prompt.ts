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
