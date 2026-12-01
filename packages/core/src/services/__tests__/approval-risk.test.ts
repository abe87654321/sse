import { deriveApprovalRisk } from '../approval-risk';
import type { InvoiceVerificationSummary, VerificationCheck } from '@sse/shared';

const check = (over: Partial<VerificationCheck>): VerificationCheck => ({
  key: 'x',
  label: 'x',
  ok: false,
  severity: 'warning',
  ...over,
});

function summary(over: Partial<InvoiceVerificationSummary>): InvoiceVerificationSummary {
  return {
    status: 'pass',
    checkedAt: '2026-12-01T00:00:00.000Z',
    summary: '',
    counts: { total: 1, pass: 1, warning: 0, unverified: 0, pending: 0 },
    checks: [],
    invoices: [],
    ...over,
  };
}

describe('deriveApprovalRisk', () => {
  it('passes when everything is clean', () => {
    expect(deriveApprovalRisk(summary({})).risk).toBe('pass');
  });

  it('passes when there are no invoices', () => {
    expect(deriveApprovalRisk(summary({ status: 'no_invoices' })).risk).toBe('pass');
  });

  it('blocks on a duplicate invoice even when severity is warning', () => {
    const s = summary({
      status: 'warning',
      invoices: [
        {
          invoiceId: 'i1',
          itemId: 'it1',
          fileName: 'a.pdf',
          status: 'warning',
          checks: [check({ key: 'duplicate', label: '重复发票', severity: 'warning' })],
          duplicates: [],
        },
      ],
    });
    const r = deriveApprovalRisk(s);
    expect(r.risk).toBe('blocked');
    expect(r.reasons[0]).toMatchObject({ code: 'duplicate', severity: 'error' });
  });

  it('blocks on an item_amount error', () => {
    const s = summary({
      status: 'warning',
      invoices: [
        {
          invoiceId: 'i1',
          itemId: 'it1',
          fileName: 'a.pdf',
          status: 'warning',
          checks: [check({ key: 'item_amount', severity: 'error', expected: 580, actual: 600 })],
          duplicates: [],
        },
      ],
    });
    expect(deriveApprovalRisk(s).risk).toBe('blocked');
  });

  it('does not block on a report_total mismatch (warning)', () => {
    const s = summary({
      status: 'warning',
      checks: [check({ key: 'report_total', severity: 'warning' })],
    });
    expect(deriveApprovalRisk(s).risk).toBe('warning');
  });

  it('reports unverified when invoices were not recognised', () => {
    expect(deriveApprovalRisk(summary({ status: 'unverified' })).risk).toBe('unverified');
  });

  it('treats a verifier error as unverified, not blocked', () => {
    expect(deriveApprovalRisk(summary({ status: 'error' })).risk).toBe('unverified');
  });

  it('collects a reason for each failing warning check', () => {
    const s = summary({
      status: 'warning',
      invoices: [
        {
          invoiceId: 'i1',
          itemId: 'it1',
          fileName: 'a.pdf',
          status: 'warning',
          checks: [check({ key: 'invoice_no' }), check({ key: 'invoice_date' })],
          duplicates: [],
        },
      ],
    });
    const r = deriveApprovalRisk(s);
    expect(r.risk).toBe('warning');
    expect(r.reasons.map((x) => x.code)).toEqual(
      expect.arrayContaining(['invoice_no', 'invoice_date']),
    );
  });
});
