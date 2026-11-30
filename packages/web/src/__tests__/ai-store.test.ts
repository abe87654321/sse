import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('@/api/index', () => ({
  default: { get: vi.fn() },
}))

import api from '@/api/index'
import { useAiStore } from '@/stores/ai'
import type { AiStatus } from '@/utils/ai-status'

const get = api.get as unknown as ReturnType<typeof vi.fn>

function sample(): AiStatus {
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
  setActivePinia(createPinia())
  get.mockReset()
})

describe('useAiStore', () => {
  it('loads status once and reuses the cache inside the TTL', async () => {
    const payload = sample()
    get.mockResolvedValue({ data: payload })
    const store = useAiStore()

    await store.refresh()
    expect(get).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledWith('/ai/status')
    expect(store.status).toEqual(payload)
    expect(store.loading).toBe(false)

    await store.refresh()
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('force-refreshes when asked', async () => {
    get.mockResolvedValue({ data: sample() })
    const store = useAiStore()

    await store.refresh()
    await store.refresh(true)
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('records an error message and leaves status null on failure', async () => {
    get.mockRejectedValue({ response: { data: { error: { message: 'boom' } } } })
    const store = useAiStore()

    await store.refresh()

    expect(store.status).toBeNull()
    expect(store.error).toBe('boom')
    expect(store.loading).toBe(false)
  })
})
