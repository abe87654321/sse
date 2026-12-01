import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'

const mocks = vi.hoisted(() => ({
  captureText: vi.fn(),
  captureImage: vi.fn(),
  captureInvoices: vi.fn(),
}))

vi.mock('@/api/ai-capture', () => mocks)

vi.mock('@/api/index', () => ({
  default: {
    get: vi.fn(async () => ({ data: null })),
    post: vi.fn(),
  },
}))

import CaptureWorkbench from '@/components/CaptureWorkbench.vue'

const features = {
  captureText: true,
  captureImage: true,
  captureInvoice: true,
  assistant: false,
}

const captureResult = {
  runId: 'run-1',
  mode: 'text',
  items: [],
  warnings: [],
  engine: {},
  elapsedMs: 10,
}

beforeEach(() => {
  mocks.captureText.mockReset()
  mocks.captureImage.mockReset()
  mocks.captureInvoices.mockReset()
  mocks.captureText.mockResolvedValue(captureResult)
})

describe('CaptureWorkbench', () => {
  it('submits text and emits the capture result', async () => {
    const wrapper = mount(CaptureWorkbench, {
      props: { features },
      global: { plugins: [createPinia()] },
    })

    await wrapper.find('textarea').setValue('打车 85')
    await wrapper.find('[data-test="capture-submit"]').trigger('click')
    await flushPromises()

    expect(mocks.captureText).toHaveBeenCalledWith('打车 85')
    expect(wrapper.emitted('result')?.[0]?.[0]).toEqual(captureResult)
  })

  it('does not call the API when the entry is disabled', async () => {
    const wrapper = mount(CaptureWorkbench, {
      props: {
        features: { ...features, captureText: false },
      },
      global: { plugins: [createPinia()] },
    })

    await wrapper.find('[data-test="capture-mode-text"]').trigger('click')
    await wrapper.find('textarea').setValue('打车 85')
    await wrapper.find('[data-test="capture-submit"]').trigger('click')
    await flushPromises()

    expect(mocks.captureText).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="ai-setup-guide"]').exists()).toBe(true)
  })

  it('shows an inline error when capture fails', async () => {
    mocks.captureText.mockRejectedValue({
      response: { data: { error: { code: 'AI_TIMEOUT', message: '这次有点慢' } } },
    })
    const wrapper = mount(CaptureWorkbench, {
      props: { features },
      global: { plugins: [createPinia()] },
    })

    await wrapper.find('textarea').setValue('打车 85')
    await wrapper.find('[data-test="capture-submit"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('这次有点慢')
  })
})
