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

  it('stops the buyer tax id at the tax id when another field follows on the same line', () => {
    const result = extractInvoiceDataFromMarkdown(
      '购方纳税人识别号：91330100MA2XXXXX1A 购方名称：某某科技有限公司',
    );
    expect(result.buyerTaxId).toBe('91330100MA2XXXXX1A');
  });
});
