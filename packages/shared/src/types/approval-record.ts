import type { ApprovalRiskReason, VerificationStatus } from './invoice-verification';

export type ApprovalRecord = {
  id: string;
  reportId: string;
  step: number;
  approverId: string;
  stepStartedAt: Date;
  result: string;
  comment?: string;
  approvedAt?: Date;
  reminderSentAt?: Date;
  escalatedAt?: Date;
};

export type ApprovalListRisk = 'green' | 'yellow' | 'red';

export type PendingApproval = {
  id: string;
  reportId: string;
  step: number;
  approverId: string;
  stepStartedAt: string;
  result: string;
  serialNo: string;
  title: string;
  totalAmount: number;
  userId: string;
  applicantName: string;
  department: string;
  waitingHours: number;
  risk: ApprovalListRisk;
  riskReasons: ApprovalRiskReason[];
  verificationStatus: VerificationStatus;
};

export type ApprovalBatchAction = 'approve' | 'reject';

export type ApprovalBatchRequest = {
  action: ApprovalBatchAction;
  ids: string[];
  comment?: string;
  acknowledgeVerification?: boolean;
};

export type ApprovalBatchResult = {
  id: string;
  ok: boolean;
  code?: string;
  message?: string;
};

export type ApprovalBatchResponse = {
  results: ApprovalBatchResult[];
};
