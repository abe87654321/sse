import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'

const mocks = vi.hoisted(() => ({ get: vi.fn() }))

vi.mock('@/api/index', () => ({
  default: { get: mocks.get },
}))

import AiStatusBadge from '@/components/AiStatusBadge.vue'
import AiSetupGuide from '@/components/AiSetupGuide.vue'
import type { AiStatus } from '@/utils/ai-status'

function fixture(): AiStatus {
  return {
    checkedAt: new Date().toISOString(),
    engines: {
      fill: { state: 'ready', label: '文字识别', reason: null, action: 'admin' },
      vision: { state: 'disabled', label: '截图识别', reason: 'VISION_DISABLED', action: 'admin' },
      ocr: { state: 'ready', label: '发票 OCR', reason: null, action: 'admin' },
    },
    features: {
      captureText: true,
      captureImage: false,
      captureInvoice: true,
      assistant: false,
    },
  }
}

beforeEach(() => {
  mocks.get.mockReset()
  mocks.get.mockResolvedValue({ data: fixture() })
})

describe('AiStatusBadge', () => {
  it('shows a partial summary and opens the setup guide', async () => {
    const wrapper = mount(AiStatusBadge, { global: { plugins: [createPinia()] } })
    await flushPromises()

    const badge = wrapper.find('[data-testid="ai-status-badge"]')
    expect(badge.text()).toContain('AI 部分不可用')

    await badge.trigger('click')
    const guide = wrapper.find('[data-testid="ai-setup-guide"]')
    expect(guide.exists()).toBe(true)
    expect(guide.text()).toContain('截图识别')
    expect(guide.text()).toContain('未启用')
  })
})

describe('AiSetupGuide', () => {
  it('lists each engine and emits close', async () => {
    const wrapper = mount(AiSetupGuide, {
      props: { open: true, status: fixture() },
    })

    const guide = wrapper.find('[data-testid="ai-setup-guide"]')
    expect(guide.text()).toContain('文字识别')
    expect(guide.text()).toContain('发票 OCR')
    expect(guide.text()).toContain('可用')

    await wrapper.find('.ai-guide-close').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('renders nothing when closed', () => {
    const wrapper = mount(AiSetupGuide, { props: { open: false, status: null } })
    expect(wrapper.find('[data-testid="ai-setup-guide"]').exists()).toBe(false)
  })
})
