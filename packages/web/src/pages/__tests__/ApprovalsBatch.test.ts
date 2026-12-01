import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}))

vi.mock('../../api/index', () => ({
  default: {
    get: mocks.get,
    post: mocks.post,
  },
}))

import Approvals from '../Approvals.vue'

const pending = [
  {
    id: 'ar-1', reportId: 'r-1', step: 1, approverId: 'u-1', stepStartedAt: '2026-11-27T00:00:00.000Z',
    result: 'pending', serialNo: 'RE-1', title: '正常单', totalAmount: 100, userId: 'owner-1',
    applicantName: '张三', department: '技术部', waitingHours: 2, risk: 'green', riskReasons: [],
    verificationStatus: 'pass',
  },
  {
    id: 'ar-2', reportId: 'r-2', step: 1, approverId: 'u-1', stepStartedAt: '2026-11-25T00:00:00.000Z',
    result: 'pending', serialNo: 'RE-2', title: '风险单', totalAmount: 6000, userId: 'owner-2',
    applicantName: '李四', department: '技术部', waitingHours: 50, risk: 'red',
    riskReasons: [{ code: 'amount_over_threshold', label: '金额超过单笔阈值 ¥5000', severity: 'error' }],
    verificationStatus: 'pass',
  },
  {
    id: 'ar-3', reportId: 'r-3', step: 1, approverId: 'u-1', stepStartedAt: '2026-11-26T00:00:00.000Z',
    result: 'pending', serialNo: 'RE-3', title: '注意单', totalAmount: 300, userId: 'owner-3',
    applicantName: '王五', department: '市场部', waitingHours: 49, risk: 'yellow',
    riskReasons: [{ code: 'waiting_long', label: '已等待超过 48 小时', severity: 'warning' }],
    verificationStatus: 'pass',
  },
]

function mountPage() {
  mocks.get.mockResolvedValue({ data: pending })
  return mount(Approvals)
}

function cardByTitle(wrapper: ReturnType<typeof mountPage>, title: string) {
  return wrapper.findAll('.approval-card').find((card) => card.text().includes(title))!
}

beforeEach(() => {
  vi.stubEnv('VITE_APPROVAL_BATCH', 'true')
  mocks.get.mockReset()
  mocks.post.mockReset()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('Approvals risk and batch', () => {
  it('shows risk badges, waiting time and hides quick approve for red items', async () => {
    const wrapper = mountPage()
    await flushPromises()

    const red = cardByTitle(wrapper, '风险单')
    expect(red.text()).toContain('风险')
    expect(red.text()).toContain('等待 50h')
    expect(red.find('.approval-actions .btn-primary').exists()).toBe(false)
    expect(red.text()).toContain('查看')

    const green = cardByTitle(wrapper, '正常单')
    expect(green.find('.approval-actions .btn-primary').exists()).toBe(true)
  })

  it('posts selected items to the batch endpoint and shows a partial-failure summary', async () => {
    const wrapper = mountPage()
    await flushPromises()

    mocks.post.mockResolvedValue({
      data: {
        results: [
          { id: 'ar-1', ok: true },
          { id: 'ar-2', ok: false, code: 'RISK_RED_SKIPPED', message: '红色风险项已跳过' },
        ],
      },
    })

    const boxes = wrapper.findAll('.row-select')
    await boxes[0].setValue(true)
    await boxes[1].setValue(true)

    await wrapper.find('[data-test="batch-approve"]').trigger('click')
    await flushPromises()

    expect(mocks.post).toHaveBeenCalledWith('/approvals/batch', expect.objectContaining({
      action: 'approve',
      ids: ['ar-1', 'ar-2'],
      acknowledgeVerification: false,
    }))
    const summary = wrapper.find('[data-test="batch-summary"]')
    expect(summary.exists()).toBe(true)
    expect(summary.text()).toContain('1 成功，1 失败')
    expect(summary.text()).toContain('红色风险项已跳过')
  })
})
