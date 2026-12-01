import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import CaptureReviewSheet from '@/components/CaptureReviewSheet.vue'
import type { CaptureResult } from '@/types/ai-capture'

const categories = [
  { id: 'c1', name: '交通' },
  { id: 'c2', name: '住宿' },
]

function result(overrides: Partial<CaptureResult> = {}): CaptureResult {
  return {
    runId: 'run-1',
    mode: 'text',
    items: [
      {
        categoryId: 'c1',
        categoryName: '交通',
        amount: 85,
        expenseDate: '2026-11-29',
        description: '打车去机场',
        confidence: 0.95,
        source: { kind: 'text', text: '打车 85' },
        warnings: [],
      },
    ],
    titleSuggestion: '11月打车去机场',
    warnings: [],
    engine: { fill: 'qwen2.5:7b' },
    elapsedMs: 820,
    ...overrides,
  }
}

describe('CaptureReviewSheet', () => {
  it('renders editable rows and emits apply', async () => {
    const wrapper = mount(CaptureReviewSheet, {
      props: { open: true, result: result(), categories },
    })

    expect((wrapper.find('.capture-description').element as HTMLInputElement).value).toBe('打车去机场')
    expect(wrapper.text()).toContain('高')

    await wrapper.find('[data-test="capture-apply"]').trigger('click')
    expect(wrapper.emitted('apply')?.[0]?.[0]).toEqual({
      title: '11月打车去机场',
      items: [
        {
          categoryId: 'c1',
          amount: 85,
          expenseDate: '2026-11-29',
          description: '打车去机场',
        },
      ],
    })
  })

  it('disables apply when the category is unknown', () => {
    const unknown = result()
    unknown.items[0].categoryId = null
    unknown.items[0].categoryName = '其他'
    unknown.items[0].warnings = ['CATEGORY_UNKNOWN']

    const wrapper = mount(CaptureReviewSheet, {
      props: { open: true, result: unknown, categories },
    })

    const button = wrapper.find('[data-test="capture-apply"]')
    expect(button.attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-test="capture-unknown"]').exists()).toBe(true)
  })

  it('emits cancel without touching the form', async () => {
    const wrapper = mount(CaptureReviewSheet, {
      props: { open: true, result: result(), categories },
    })
    await wrapper.find('[data-test="capture-cancel"]').trigger('click')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
  })
})
