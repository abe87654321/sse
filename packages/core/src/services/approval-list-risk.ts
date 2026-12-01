import type {
  ApprovalListRisk,
  ApprovalRiskReason,
  VerificationCheck,
  VerificationStatus,
} from '@sse/shared';
import { deriveApprovalRisk } from './approval-risk';

export type ApprovalListRiskInput = {
  verification: {
    status: VerificationStatus;
    checks?: VerificationCheck[];
    invoices?: Array<{ checks?: VerificationCheck[] }>;
  };
  amount: number;
  waitingHours: number;
  recentRejections: number;
  isFirstOrder: boolean;
  redAmountThreshold?: number;
};

const DEFAULT_RED_AMOUNT_THRESHOLD = 5000;
const LONG_WAIT_HOURS = 48;

export function deriveApprovalListRisk(
  input: ApprovalListRiskInput,
): { risk: ApprovalListRisk; reasons: ApprovalRiskReason[] } {
  const threshold = input.redAmountThreshold ?? DEFAULT_RED_AMOUNT_THRESHOLD;
  const verificationRisk = deriveApprovalRisk(input.verification).risk;

  const red: ApprovalRiskReason[] = [];
  if (verificationRisk === 'blocked') {
    red.push({
      code: 'verification_blocked',
      label: '存在阻断性核对差异',
      severity: 'error',
      checkKey: 'verification',
    });
  }
  if (input.amount > threshold) {
    red.push({
      code: 'amount_over_threshold',
      label: `金额超过单笔阈值 ¥${threshold}`,
      severity: 'error',
    });
  }
  if (input.recentRejections >= 2) {
    red.push({
      code: 'recent_rejections',
      label: '申请人近 30 天被驳回 2 次以上',
      severity: 'error',
    });
  }
  if (red.length > 0) {
    return { risk: 'red', reasons: red };
  }

  const yellow: ApprovalRiskReason[] = [];
  if (verificationRisk === 'warning') {
    yellow.push({ code: 'verification_warning', label: '存在核对差异', severity: 'warning' });
  }
  if (verificationRisk === 'unverified') {
    yellow.push({ code: 'verification_unverified', label: '发票未识别', severity: 'warning' });
  }
  if (input.waitingHours > LONG_WAIT_HOURS) {
    yellow.push({ code: 'waiting_long', label: '已等待超过 48 小时', severity: 'warning' });
  }
  if (input.isFirstOrder) {
    yellow.push({ code: 'first_order', label: '申请人首单', severity: 'info' });
  }
  if (yellow.length > 0) {
    return { risk: 'yellow', reasons: yellow };
  }

  return { risk: 'green', reasons: [] };
}
