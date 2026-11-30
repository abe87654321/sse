export type AiEngineState = 'ready' | 'degraded' | 'disabled'

export type AiEngineReason =
  | 'AI_DISABLED'
  | 'AI_NOT_CONFIGURED'
  | 'AI_LAST_CALL_FAILED'
  | 'VISION_DISABLED'
  | 'VISION_NOT_CONFIGURED'
  | 'OCR_DISABLED'
  | 'OCR_NOT_CONFIGURED'

export interface AiEngineStatus {
  state: AiEngineState
  label: string
  reason: AiEngineReason | null
  action: 'admin' | null
  endpoint?: string
  model?: string
  provider?: string
  lastError?: string
}

export interface AiStatus {
  checkedAt: string
  engines: {
    fill: AiEngineStatus
    vision: AiEngineStatus
    ocr: AiEngineStatus
  }
  features: {
    captureText: boolean
    captureImage: boolean
    captureInvoice: boolean
    assistant: boolean
  }
}

export type AiFeature = keyof AiStatus['features']

export const AI_STATUS_TTL_MS = 60_000

const FEATURE_LABELS: Record<AiFeature, string> = {
  captureText: '文字识别',
  captureImage: '截图识别',
  captureInvoice: '发票识别',
  assistant: 'AI 助手',
}

export function aiFeatureLabel(feature: AiFeature): string {
  return FEATURE_LABELS[feature]
}

export function aiStatusShouldRefresh(
  checkedAt: string | null | undefined,
  nowMs: number,
  ttlMs = AI_STATUS_TTL_MS,
): boolean {
  if (!checkedAt) return true
  const checked = Date.parse(checkedAt)
  if (Number.isNaN(checked)) return true
  return nowMs - checked >= ttlMs
}

export function isAiFeatureEnabled(
  status: AiStatus | null | undefined,
  feature: AiFeature,
): boolean {
  return Boolean(status?.features?.[feature])
}

export type AiTone = 'ready' | 'partial' | 'off' | 'unknown'

export interface AiSummary {
  tone: AiTone
  label: string
}

export function summarizeAiStatus(status: AiStatus | null | undefined): AiSummary {
  if (!status) return { tone: 'unknown', label: 'AI 状态检测中' }
  const engines = [status.engines.fill, status.engines.vision, status.engines.ocr]
  const usable = engines.filter((engine) => engine.state !== 'disabled').length
  if (usable === 0) return { tone: 'off', label: 'AI 未启用' }
  if (engines.some((engine) => engine.state !== 'ready')) {
    return { tone: 'partial', label: 'AI 部分不可用' }
  }
  return { tone: 'ready', label: 'AI 可用' }
}

export function engineReasonText(engine: AiEngineStatus): string {
  switch (engine.reason) {
    case 'AI_DISABLED':
    case 'VISION_DISABLED':
    case 'OCR_DISABLED':
      return '未启用'
    case 'AI_NOT_CONFIGURED':
    case 'VISION_NOT_CONFIGURED':
    case 'OCR_NOT_CONFIGURED':
      return '配置不完整'
    case 'AI_LAST_CALL_FAILED':
      return engine.lastError ? `上次调用失败：${engine.lastError}` : '上次调用失败'
    default:
      return '可用'
  }
}
