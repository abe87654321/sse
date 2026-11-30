import { describe, expect, it } from 'vitest'
import {
  AI_STATUS_TTL_MS,
  aiFeatureLabel,
  aiStatusShouldRefresh,
  engineReasonText,
  isAiFeatureEnabled,
  summarizeAiStatus,
  type AiEngineStatus,
  type AiStatus,
} from '@/utils/ai-status'

function engine(overrides: Partial<AiEngineStatus> = {}): AiEngineStatus {
  return { state: 'ready', label: 'x', reason: null, action: 'admin', ...overrides }
}

function status(overrides: Partial<AiStatus['features']> = {}, engines?: Partial<AiStatus['engines']>): AiStatus {
  return {
    checkedAt: '2026-11-30T00:00:00.000Z',
    engines: {
      fill: engine({ label: '文字识别' }),
      vision: engine({ label: '截图识别' }),
      ocr: engine({ label: '发票 OCR' }),
      ...engines,
    },
    features: {
      captureText: true,
      captureImage: true,
      captureInvoice: true,
      assistant: false,
      ...overrides,
    },
  }
}

describe('aiStatusShouldRefresh', () => {
  it('refreshes when there is no cached status', () => {
    expect(aiStatusShouldRefresh(null, 0)).toBe(true)
    expect(aiStatusShouldRefresh(undefined, 0)).toBe(true)
  })

  it('refreshes on an unparseable timestamp', () => {
    expect(aiStatusShouldRefresh('not-a-date', Date.now())).toBe(true)
  })

  it('uses the TTL window', () => {
    const checked = '2026-11-30T00:00:00.000Z'
    const checkedMs = Date.parse(checked)
    expect(aiStatusShouldRefresh(checked, checkedMs + AI_STATUS_TTL_MS - 1)).toBe(false)
    expect(aiStatusShouldRefresh(checked, checkedMs + AI_STATUS_TTL_MS)).toBe(true)
  })
})

describe('isAiFeatureEnabled', () => {
  it('is false without a status', () => {
    expect(isAiFeatureEnabled(null, 'captureText')).toBe(false)
  })

  it('reads the feature flag', () => {
    const value = status({ captureImage: false })
    expect(isAiFeatureEnabled(value, 'captureText')).toBe(true)
    expect(isAiFeatureEnabled(value, 'captureImage')).toBe(false)
    expect(isAiFeatureEnabled(value, 'assistant')).toBe(false)
  })
})

describe('summarizeAiStatus', () => {
  it('is unknown before the first load', () => {
    expect(summarizeAiStatus(null)).toEqual({ tone: 'unknown', label: 'AI 状态检测中' })
  })

  it('reports off when every engine is disabled', () => {
    const value = status({}, {
      fill: engine({ state: 'disabled' }),
      vision: engine({ state: 'disabled' }),
      ocr: engine({ state: 'disabled' }),
    })
    expect(summarizeAiStatus(value)).toEqual({ tone: 'off', label: 'AI 未启用' })
  })

  it('reports partial when some engines are disabled or degraded', () => {
    const value = status({}, {
      vision: engine({ state: 'disabled' }),
    })
    expect(summarizeAiStatus(value)).toEqual({ tone: 'partial', label: 'AI 部分不可用' })
  })

  it('reports ready when all engines are ready', () => {
    expect(summarizeAiStatus(status())).toEqual({ tone: 'ready', label: 'AI 可用' })
  })
})

describe('engineReasonText', () => {
  it('maps reasons to human text', () => {
    expect(engineReasonText(engine({ reason: 'AI_DISABLED' }))).toBe('未启用')
    expect(engineReasonText(engine({ reason: 'OCR_NOT_CONFIGURED' }))).toBe('配置不完整')
    expect(engineReasonText(engine({ reason: 'AI_LAST_CALL_FAILED' }))).toBe('上次调用失败')
    expect(
      engineReasonText(engine({ reason: 'AI_LAST_CALL_FAILED', lastError: 'refused' })),
    ).toBe('上次调用失败：refused')
    expect(engineReasonText(engine({ reason: null }))).toBe('可用')
  })
})

describe('aiFeatureLabel', () => {
  it('labels each feature', () => {
    expect(aiFeatureLabel('captureText')).toBe('文字识别')
    expect(aiFeatureLabel('captureImage')).toBe('截图识别')
    expect(aiFeatureLabel('captureInvoice')).toBe('发票识别')
    expect(aiFeatureLabel('assistant')).toBe('AI 助手')
  })
})
