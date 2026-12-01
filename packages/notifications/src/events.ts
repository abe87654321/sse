import { NotificationTriggerType } from '@sse/shared';
import { escapeHtml } from './utils/html';
import type { SmsMessage } from './channels/sms-template';

export type NotificationMessage = {
  type: NotificationTriggerType;
  title: string;
  body: string;
  channels: ('sms' | 'email')[];
  emailBody?: string;
  sms?: SmsMessage;
  reportId?: string;
};

type ReportRef = { id?: string; serialNo: string; title: string };

export function expenseApprovedMessage(report: ReportRef): NotificationMessage {
  return {
    type: NotificationTriggerType.APPROVED,
    title: '报销单已通过',
    body: `你的报销单 ${report.serialNo}「${report.title}」已全部审批通过。`,
    channels: [],
    reportId: report.id,
  };
}

export function expenseRejectedMessage(
  report: ReportRef,
  comment: string,
): NotificationMessage {
  return {
    type: NotificationTriggerType.REJECTED,
    title: '报销单被驳回',
    body: `你的报销单 ${report.serialNo}「${report.title}」被驳回：${comment}`,
    channels: ['sms', 'email'],
    emailBody: `<p>你的报销单 ${escapeHtml(report.serialNo)}「${escapeHtml(report.title)}」被驳回：${escapeHtml(comment)}</p>`,
    sms: { templateKey: 'rejected', params: { code: report.serialNo } },
    reportId: report.id,
  };
}

export function paymentPaidMessage(report: ReportRef): NotificationMessage {
  return {
    type: NotificationTriggerType.PAID,
    title: '报销款已支付',
    body: `你的报销单 ${report.serialNo}「${report.title}」已完成打款。`,
    channels: ['sms', 'email'],
    sms: { templateKey: 'paid', params: { code: report.serialNo } },
    reportId: report.id,
  };
}

export function expenseWithdrawnMessage(report: ReportRef): NotificationMessage {
  return {
    type: NotificationTriggerType.WITHDRAWN,
    title: '报销单已撤回',
    body: `申请人撤回了报销单 ${report.serialNo}「${report.title}」，无需继续审批。`,
    channels: [],
    reportId: report.id,
  };
}

export function welcomeMessage(user: { name: string }): NotificationMessage {
  return {
    type: NotificationTriggerType.WELCOME,
    title: '欢迎加入 SSE',
    body: `${user.name}，你的账号已创建，请登录系统完善个人信息。`,
    channels: ['email'],
    emailBody: `<p>${escapeHtml(user.name)}，你的账号已创建，请登录系统完善个人信息。</p>`,
  };
}
