import type { AiConfig, EngineTestHistoryEntry } from '@sse/ai';
import { visionEngineIssue } from './ai-engines';

export type AiEngineState = 'ready' | 'degraded' | 'disabled';
export type AiEngineName = 'fill' | 'vision' | 'ocr';
export type AiEngineReason =
  | 'AI_DISABLED'
  | 'AI_NOT_CONFIGURED'
  | 'AI_LAST_CALL_FAILED'
  | 'VISION_DISABLED'
  | 'VISION_NOT_CONFIGURED'
  | 'OCR_DISABLED'
  | 'OCR_NOT_CONFIGURED';

export interface AiEngineStatus {
  state: AiEngineState;
  label: string;
  reason: AiEngineReason | null;
  action: 'admin' | null;
  endpoint?: string;
  model?: string;
  provider?: string;
  lastError?: string;
}

export interface AiStatusFeatures {
  captureText: boolean;
  captureImage: boolean;
  captureInvoice: boolean;
  assistant: boolean;
}

export interface AiStatus {
  checkedAt: string;
  engines: Record<AiEngineName, AiEngineStatus>;
  features: AiStatusFeatures;
}

export interface BuildAiStatusOptions {
  includeDetails?: boolean;
  history?: EngineTestHistoryEntry[];
  now?: () => Date;
}

function normalizeEndpoint(value?: string): string {
  return (value ?? '')
    .trim()
    .replace(/\/+$/, '')
    .toLowerCase();
}

function findHistory(
  history: EngineTestHistoryEntry[],
  type: EngineTestHistoryEntry['type'],
  endpoint?: string,
): EngineTestHistoryEntry | undefined {
  const target = normalizeEndpoint(endpoint);
  return history.find((entry) => {
    if (entry.type !== type) return false;
    if (!target) return true;
    return normalizeEndpoint(entry.endpoint) === target;
  });
}

function detailFields(
  includeDetails: boolean,
  fields: { endpoint?: string; model?: string; provider?: string },
): Pick<AiEngineStatus, 'endpoint' | 'model' | 'provider'> {
  if (!includeDetails) return {};
  return {
    ...(fields.endpoint ? { endpoint: fields.endpoint } : {}),
    ...(fields.model ? { model: fields.model } : {}),
    ...(fields.provider ? { provider: fields.provider } : {}),
  };
}

function failureResult(
  includeDetails: boolean,
  entry: EngineTestHistoryEntry | undefined,
): Pick<AiEngineStatus, 'state' | 'reason' | 'lastError'> {
  if (!entry || entry.success) {
    return { state: 'ready', reason: null };
  }
  return {
    state: 'degraded',
    reason: 'AI_LAST_CALL_FAILED',
    ...(includeDetails && entry.error?.message ? { lastError: entry.error.message } : {}),
  };
}

function fillStatus(
  config: AiConfig,
  includeDetails: boolean,
  history: EngineTestHistoryEntry[],
): AiEngineStatus {
  const fill = config.fillEngine;
  const base: AiEngineStatus = {
    state: 'disabled',
    label: '文字识别',
    reason: null,
    action: 'admin',
    ...detailFields(includeDetails, { endpoint: fill.endpoint, model: fill.model }),
  };

  if (!fill.enabled) return { ...base, reason: 'AI_DISABLED' };
  if (!fill.endpoint || !fill.model) return { ...base, reason: 'AI_NOT_CONFIGURED' };

  const last =
    findHistory(history, 'fill', fill.endpoint) ??
    findHistory(history, 'connection', fill.endpoint);
  return { ...base, ...failureResult(includeDetails, last) };
}

function visionStatus(
  config: AiConfig,
  includeDetails: boolean,
  history: EngineTestHistoryEntry[],
): AiEngineStatus {
  const vision = config.visionEngine;
  const base: AiEngineStatus = {
    state: 'disabled',
    label: '截图识别',
    reason: null,
    action: 'admin',
    ...detailFields(includeDetails, { endpoint: vision.endpoint, model: vision.model }),
  };

  const issue = visionEngineIssue(config);
  if (issue === 'disabled') return { ...base, reason: 'VISION_DISABLED' };
  if (issue) return { ...base, reason: 'VISION_NOT_CONFIGURED' };

  const last = findHistory(history, 'connection', vision.endpoint);
  return { ...base, ...failureResult(includeDetails, last) };
}

function ocrConfigured(config: AiConfig): boolean {
  const ocr = config.ocrEngine;
  if (ocr.provider === 'mineru') return Boolean(ocr.mineruToken);
  if (ocr.provider === 'paddle') return Boolean(ocr.paddleEndpoint);
  return Boolean(ocr.visionEndpoint && ocr.visionModel);
}

function ocrStatus(
  config: AiConfig,
  includeDetails: boolean,
  history: EngineTestHistoryEntry[],
): AiEngineStatus {
  const ocr = config.ocrEngine;
  const endpoint =
    ocr.provider === 'mineru'
      ? ocr.mineruEndpoint
      : ocr.provider === 'paddle'
        ? ocr.paddleEndpoint
        : ocr.visionEndpoint;
  const base: AiEngineStatus = {
    state: 'disabled',
    label: '发票 OCR',
    reason: null,
    action: 'admin',
    ...detailFields(includeDetails, {
      endpoint,
      provider: ocr.provider,
      model: ocr.provider === 'vision' ? ocr.visionModel : undefined,
    }),
  };

  if (!ocr.enabled) return { ...base, reason: 'OCR_DISABLED' };
  if (!ocrConfigured(config)) return { ...base, reason: 'OCR_NOT_CONFIGURED' };

  const last = findHistory(history, 'ocr', endpoint);
  return { ...base, ...failureResult(includeDetails, last) };
}

export function buildAiStatus(
  config: AiConfig,
  options: BuildAiStatusOptions = {},
): AiStatus {
  const includeDetails = options.includeDetails === true;
  const history = options.history ?? [];
  const now = options.now ?? (() => new Date());

  const engines = {
    fill: fillStatus(config, includeDetails, history),
    vision: visionStatus(config, includeDetails, history),
    ocr: ocrStatus(config, includeDetails, history),
  };

  return {
    checkedAt: now().toISOString(),
    engines,
    features: {
      captureText: engines.fill.state !== 'disabled',
      captureImage: engines.vision.state !== 'disabled',
      captureInvoice: engines.ocr.state !== 'disabled',
      assistant: false,
    },
  };
}
