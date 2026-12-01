import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../../api/index', () => ({
  default: {
    get: mocks.get,
    post: mocks.post,
    put: mocks.put,
    delete: mocks.delete,
  },
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }),
  useRoute: () => ({ name: 'ExpenseEdit', params: { id: 'r1' } }),
}))

const draftMocks = vi.hoisted(() => ({
  loadDraftFields: vi.fn(),
  saveDraftFields: vi.fn(),
  clearDraftFields: vi.fn(),
  loadDraftFiles: vi.fn(),
  saveDraftFiles: vi.fn(),
  clearDraftFiles: vi.fn(),
  hasDraftContent: vi.fn(),
}))

vi.mock('../../utils/expense-draft', () => ({
  loadDraftFields: draftMocks.loadDraftFields,
  saveDraftFields: draftMocks.saveDraftFields,
  clearDraftFields: draftMocks.clearDraftFields,
  loadDraftFiles: draftMocks.loadDraftFiles,
  saveDraftFiles: draftMocks.saveDraftFiles,
  clearDraftFiles: draftMocks.clearDraftFiles,
  hasDraftContent: draftMocks.hasDraftContent,
}))

import ExpenseForm from '../ExpenseForm.vue'

function expenseFixture(verificationSummary: any) {
  return {
    report: { id: 'r1', title: '差旅', description: '' },
    items: [
      { id: 'it1', categoryId: 'c1', amount: 600, expenseDate: '2026-11-21', description: '住宿' },
    ],
    invoices: [],
    verificationSummary,
    viewerActions: null,
  }
}

function mountPage(verificationSummary: any) {
  mocks.get.mockImplementation((url: string) => {
    if (url === '/ai/status') {
      const engine = { state: 'ready', label: 'ok', reason: null, action: 'admin' }
      return Promise.resolve({
        data: {
          checkedAt: new Date().toISOString(),
          engines: { fill: engine, vision: engine, ocr: engine },
          features: { captureText: true, captureImage: true, captureInvoice: true, assistant: false },
        },
      })
    }
    if (url === '/categories') return Promise.resolve({ data: [{ id: 'c1', name: '交通' }] })
    if (url.startsWith('/expenses/')) return Promise.resolve({ data: expenseFixture(verificationSummary) })
    return Promise.resolve({ data: [] })
  })
  return mount(ExpenseForm, {
    global: { plugins: [createPinia()], stubs: { InvoiceVerificationPanel: true } },
  })
}

beforeEach(() => {
  vi.stubEnv('VITE_POLICY_PRECHECK', 'true')
  mocks.get.mockReset()
  mocks.post.mockReset()
  mocks.put.mockReset()
  mocks.delete.mockReset()
  draftMocks.loadDraftFields.mockReset()
  draftMocks.loadDraftFields.mockReturnValue(null)
  draftMocks.loadDraftFiles.mockReset()
  draftMocks.loadDraftFiles.mockResolvedValue([])
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('ExpenseForm verification gate', () => {
  it('disables submit when the loaded summary is blocked', async () => {
    const wrapper = mountPage({ status: 'warning', risk: 'blocked', summary: '' })
    await flushPromises()

    const submit = wrapper.find('[data-test="submit-expense"]')
    expect(submit.attributes('disabled')).toBeDefined()
  })

  it('renders the concrete diff returned by a 409 and blocks submit', async () => {
    const wrapper = mountPage(null)
    await flushPromises()

    mocks.put.mockResolvedValue({ data: {} })
    mocks.post.mockRejectedValue({
      response: {
        status: 409,
        data: {
          error: {
            code: 'VERIFICATION_BLOCKED',
            message: '发票与明细存在阻断性差异，请先处理',
            details: {
              risk: 'blocked',
              checks: [
                {
                  key: 'item_amount',
                  label: '发票金额与明细一致',
                  severity: 'error',
                  expected: 580,
                  actual: 600,
                  message: '明细金额 ¥580.00，发票合计 ¥600.00',
                },
              ],
              verificationSummary: { status: 'warning', risk: 'blocked', summary: '' },
            },
          },
        },
      },
    })

    await wrapper.find('[data-test="submit-expense"]').trigger('click')
    await flushPromises()

    const diff = wrapper.find('[data-test="verification-diff"]')
    expect(diff.exists()).toBe(true)
    expect(diff.text()).toContain('发票金额与明细一致')
    expect(diff.text()).toContain('¥580.00')
    expect(wrapper.find('[data-test="submit-expense"]').attributes('disabled')).toBeDefined()
  })

  it('shows blocking policies from a 409 and disables submit', async () => {
    const wrapper = mountPage(null)
    await flushPromises()

    mocks.put.mockResolvedValue({ data: {} })
    mocks.post.mockRejectedValue({
      response: {
        status: 409,
        data: {
          error: {
            code: 'POLICY_BLOCKED',
            message: '存在政策阻断项，请先处理',
            details: {
              status: 'blocked',
              checks: [
                { code: 'single_limit', label: '单笔上限', severity: 'blocking', message: '单笔金额 ¥5000.00 超过上限 ¥3000.00', policyVersion: 1 },
              ],
              policyVersions: [{ policyId: 'p1', version: 1 }],
            },
          },
        },
      },
    })

    await wrapper.find('[data-test="submit-expense"]').trigger('click')
    await flushPromises()

    const policy = wrapper.find('[data-test="policy-check"]')
    expect(policy.exists()).toBe(true)
    expect(policy.text()).toContain('1 项阻断')
    expect(policy.text()).toContain('单笔上限')
    expect(wrapper.find('[data-test="submit-expense"]').attributes('disabled')).toBeDefined()
  })
})
