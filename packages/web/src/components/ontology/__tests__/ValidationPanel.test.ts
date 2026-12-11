import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({
  validate: vi.fn(),
  apiGet: vi.fn(),
}))

vi.mock('../../../api/ontology', () => ({
  ontologyApi: {
    validate: mocks.validate,
  },
}))

vi.mock('../../../api/index', () => ({ default: { get: mocks.apiGet } }))

import ValidationPanel from '../ValidationPanel.vue'

const emptyResult = {
  valid: true,
  category: null,
  matched_rule: null,
  issues: [],
  suggestions: [],
  source: 'graph',
}

const sampleReports = [
  { id: 'r1', serialNo: 'RE-20260101-001', title: '测试单据', totalAmount: 1200, status: 'draft' },
]

type CategoryOption = { id: string; name: string }

function mockApiGet(overrides: {
  reports?: typeof sampleReports
  reportsError?: boolean
  categories?: CategoryOption[]
} = {}) {
  const reports = overrides.reports ?? sampleReports
  const categories = overrides.categories ?? []
  mocks.apiGet.mockImplementation((url: string) => {
    if (url === '/expenses') {
      if (overrides.reportsError) return Promise.reject(new Error('boom'))
      return Promise.resolve({ data: { results: reports, total: reports.length } })
    }
    if (url === '/categories') return Promise.resolve({ data: categories })
    return Promise.reject(new Error('unexpected url ' + url))
  })
}

describe('ValidationPanel', () => {
  beforeEach(() => {
    mocks.validate.mockReset()
    mocks.validate.mockResolvedValue({ data: emptyResult })
    mocks.apiGet.mockReset()
    mockApiGet()
  })

  it('lists /categories options and sends category_id when one is selected', async () => {
    mockApiGet({ categories: [{ id: 'c1', name: '差旅' }] })
    const wrapper = mount(ValidationPanel)
    await flushPromises()
    expect(mocks.apiGet).toHaveBeenCalledWith('/categories')
    const options = wrapper.find('select[aria-label="类别"]').findAll('option')
    expect(options.map((o) => o.text())).toContain('差旅')
    await wrapper.find('select[aria-label="类别"]').setValue('c1')
    await wrapper.find('input[aria-label="金额"]').setValue('300')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.validate).toHaveBeenCalledWith({ amount: 300, category_id: 'c1' })
  })

  it('submits without category_id when no category is selected', async () => {
    const wrapper = mount(ValidationPanel)
    await flushPromises()
    await wrapper.find('input[aria-label="金额"]').setValue('300')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.validate).toHaveBeenCalledWith({ amount: 300 })
  })

  it('loads the first 50 expense reports on mount', async () => {
    const wrapper = mount(ValidationPanel)
    await flushPromises()
    expect(mocks.apiGet).toHaveBeenCalledWith('/expenses', { params: { page: 1, pageSize: 50 } })
  })

  it('truncates the report dropdown to the 50 loaded options', async () => {
    mockApiGet({
      reports: Array.from({ length: 50 }, (_, i) => ({
        id: `r${i}`,
        serialNo: `RE-${i}`,
        title: `单据 ${i}`,
        totalAmount: i + 1,
        status: 'draft',
      })),
    })
    const wrapper = mount(ValidationPanel)
    await flushPromises()
    const options = wrapper.find('select[aria-label="报销单"]').findAll('option')
    expect(options).toHaveLength(51)
  })

  it('selecting a report auto-fills the amount and sends report_id', async () => {
    const wrapper = mount(ValidationPanel)
    await flushPromises()
    await wrapper.find('select[aria-label="报销单"]').setValue('r1')
    expect((wrapper.find('input[aria-label="金额"]').element as HTMLInputElement).value).toBe('1200')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.validate).toHaveBeenCalledWith({ amount: 1200, report_id: 'r1' })
  })

  it('manual amount overrides the report total when edited after selection', async () => {
    const wrapper = mount(ValidationPanel)
    await flushPromises()
    await wrapper.find('select[aria-label="报销单"]').setValue('r1')
    await wrapper.find('input[aria-label="金额"]').setValue('999')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.validate).toHaveBeenCalledWith({ amount: 999, report_id: 'r1' })
  })

  it('does not send report_id when no report is selected', async () => {
    const wrapper = mount(ValidationPanel)
    await flushPromises()
    await wrapper.find('input[aria-label="金额"]').setValue('88')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.validate).toHaveBeenCalledWith({ amount: 88 })
  })

  it('keeps manual mode working when /expenses fails to load', async () => {
    mockApiGet({ reportsError: true })
    const wrapper = mount(ValidationPanel)
    await flushPromises()
    await wrapper.find('input[aria-label="金额"]').setValue('50')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.validate).toHaveBeenCalledWith({ amount: 50 })
  })

  it('shows the plain-language approval chain on a passing result', async () => {
    mocks.validate.mockResolvedValueOnce({ data: { ...emptyResult, matched_rule: {
      id: 'rule1',
      uri: 'https://sse.local/rule/rule1',
      name: '小额',
      min_amount: 0,
      max_amount: 5000,
      amount_range: '0 - 5000',
      approval_steps: 2,
      approval_chain: [
        { step: 1, role: 'dept_approver', label: '部门审批人' },
        { step: 2, role: 'finance', label: '财务' },
      ],
    } } })
    const wrapper = mount(ValidationPanel)
    await flushPromises()
    await wrapper.find('input[aria-label="金额"]').setValue('100')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('.plain-summary').text()).toBe('会走:第 1 步 部门审批人 → 第 2 步 财务')
  })

  it('shows the no-rule notice when no rule matches', async () => {
    mocks.validate.mockResolvedValueOnce({ data: {
      ...emptyResult,
      valid: false,
      issues: [{ code: 'no_matching_rule', message: '未匹配到有效的审批规则', evidence: [] }],
      matched_rule: null,
    } })
    const wrapper = mount(ValidationPanel)
    await flushPromises()
    await wrapper.find('input[aria-label="金额"]').setValue('100')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('.plain-summary').text()).toBe('未匹配到审批规则')
  })

  it('shows the issue count summary when validation fails', async () => {
    mocks.validate.mockResolvedValueOnce({ data: {
      ...emptyResult,
      valid: false,
      issues: [
        { code: 'missing_approver', message: '审批步骤 1 没有在职审批人', evidence: [] },
        { code: 'invoice_not_verified', message: '发票 NO-1 核对状态为 fail', evidence: [] },
      ],
      matched_rule: {
        id: 'rule2',
        uri: 'https://sse.local/rule/rule2',
        name: '中额',
        min_amount: 0,
        max_amount: 10000,
        amount_range: '0 - 10000',
        approval_steps: 2,
        approval_chain: [
          { step: 1, role: 'dept_approver', label: '部门审批人' },
          { step: 2, role: 'finance', label: '财务' },
        ],
      },
    } })
    const wrapper = mount(ValidationPanel)
    await flushPromises()
    await wrapper.find('input[aria-label="金额"]').setValue('100')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('.plain-summary').text()).toBe('2 个问题需要处理')
  })

  it('disables the submit button while a validation is in flight', async () => {
    let resolveValidate!: (value: unknown) => void
    mocks.validate.mockImplementationOnce(() => new Promise((resolve) => { resolveValidate = resolve }))
    const wrapper = mount(ValidationPanel)
    await flushPromises()
    await wrapper.find('input[aria-label="金额"]').setValue('10')
    await wrapper.find('form').trigger('submit')
    expect((wrapper.find('button[type="submit"]').element as HTMLButtonElement).disabled).toBe(true)
    resolveValidate({ data: emptyResult })
    await flushPromises()
    expect((wrapper.find('button[type="submit"]').element as HTMLButtonElement).disabled).toBe(false)
  })

  it('shows the backend error message when validate is rejected (HTTP error contract)', async () => {
    // 锁定 HTTP 错误体（4xx/5xx → error.message）的通用展示契约。
    mocks.validate.mockRejectedValueOnce({ response: { data: { error: { message: '无权校验该报销单' } } } })
    const wrapper = mount(ValidationPanel)
    await flushPromises()
    await wrapper.find('input[aria-label="金额"]').setValue('50')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('无权校验该报销单')
  })

  it('renders the out_of_scope issue when the backend answers 200 for a report outside the viewer scope', async () => {
    // 真实后端行为：越权 report_id 不返回 403，而是 200 + out_of_scope issue（validateReportInvoices 的 isInScope 提前 return）。
    mocks.validate.mockResolvedValueOnce({ data: {
      ...emptyResult,
      valid: false,
      issues: [{ code: 'out_of_scope', message: '无权校验该报销单', evidence: ['https://sse.local/report/rX'] }],
    } })
    const wrapper = mount(ValidationPanel)
    await flushPromises()
    await wrapper.find('input[aria-label="金额"]').setValue('50')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('无权校验该报销单')
  })
})
