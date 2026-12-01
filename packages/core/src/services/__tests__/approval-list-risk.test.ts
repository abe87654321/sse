import { deriveApprovalListRisk } from '../approval-list-risk';
import type { VerificationCheck } from '@sse/shared';

const check = (over: Partial<VerificationCheck>): VerificationCheck => ({
  key: 'x',
  label: 'x',
  ok: false,
  severity: 'warning',
  ...over,
});

const base = {
  verification: { status: 'pass' as const, checks: [] as VerificationCheck[], invoices: [] as Array<{ checks?: VerificationCheck[] }> },
  amount: 600,
  waitingHours: 2,
  recentRejections: 0,
  isFirstOrder: false,
  redAmountThreshold: 5000,
};

describe('deriveApprovalListRisk', () => {
  it('is green for a clean, small, recent approval', () => {
    expect(deriveApprovalListRisk(base).risk).toBe('green');
  });

  it('is red when verification is blocked', () => {
    const result = deriveApprovalListRisk({
      ...base,
      verification: {
        status: 'warning',
        checks: [],
        invoices: [{ checks: [check({ key: 'item_amount', severity: 'error' })] }],
      },
    });
    expect(result.risk).toBe('red');
    expect(result.reasons.some((r) => r.code === 'verification_blocked')).toBe(true);
  });

  it('is red when the amount exceeds the threshold', () => {
    const result = deriveApprovalListRisk({ ...base, amount: 6000 });
    expect(result.risk).toBe('red');
    expect(result.reasons[0]).toMatchObject({ code: 'amount_over_threshold', severity: 'error' });
  });

  it('is red when the applicant has 2+ recent rejections', () => {
    const result = deriveApprovalListRisk({ ...base, recentRejections: 2 });
    expect(result.risk).toBe('red');
    expect(result.reasons[0]).toMatchObject({ code: 'recent_rejections', severity: 'error' });
  });

  it('is yellow for verification warnings', () => {
    const result = deriveApprovalListRisk({
      ...base,
      verification: { status: 'warning', checks: [], invoices: [] },
    });
    expect(result.risk).toBe('yellow');
    expect(result.reasons.some((r) => r.code === 'verification_warning')).toBe(true);
  });

  it('is yellow for unverified invoices', () => {
    const result = deriveApprovalListRisk({
      ...base,
      verification: { status: 'unverified', checks: [], invoices: [] },
    });
    expect(result.risk).toBe('yellow');
    expect(result.reasons.some((r) => r.code === 'verification_unverified')).toBe(true);
  });

  it('is yellow when waiting more than 48 hours', () => {
    const result = deriveApprovalListRisk({ ...base, waitingHours: 72 });
    expect(result.risk).toBe('yellow');
    expect(result.reasons.some((r) => r.code === 'waiting_long')).toBe(true);
  });

  it('is yellow for an applicant first order', () => {
    const result = deriveApprovalListRisk({ ...base, isFirstOrder: true });
    expect(result.risk).toBe('yellow');
    expect(result.reasons.some((r) => r.code === 'first_order')).toBe(true);
  });

  it('lets red win over yellow', () => {
    const result = deriveApprovalListRisk({
      ...base,
      amount: 6000,
      waitingHours: 72,
      isFirstOrder: true,
    });
    expect(result.risk).toBe('red');
  });
});
