import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({
  impact: vi.fn(),
  entities: vi.fn(),
  apiGet: vi.fn(),
}))

vi.mock('../../../api/ontology', () => ({
  ontologyApi: {
    entities: mocks.entities,
    impact: mocks.impact,
  },
}))

vi.mock('../../../api/index', () => ({ default: { get: mocks.apiGet } }))

import ImpactPanel from '../ImpactPanel.vue'

const emptyImpact = {
  affected_reports: [],
  affected_people: [],
  counts: { reports: 0, people: 0, pending: 0 },
  hypothetical: false,
}

const ruleRows = [
  { uri: 'https://sse.local/rule/rule-1', properties: { name: '小额', minAmount: '0', maxAmount: '5000', isActive: true } },
  { uri: 'https://sse.local/rule/rule-2', properties: { name: '大额', minAmount: '5000', maxAmount: '20000', isActive: false } },
]

const departmentRows = [
  { uri: 'https://sse.local/dept/研发', properties: { name: '研发' } },
  { uri: 'https://sse.local/dept/行政部', properties: { name: '行政部' } },
]

function mockEntities(overrides: { rules?: typeof ruleRows; departments?: typeof departmentRows } = {}) {
  mocks.entities.mockImplementation((params: { type?: string }) => {
    if (params.type === 'ApprovalRule') {
      return Promise.resolve({ data: overrides.rules ?? ruleRows })
    }
    if (params.type === 'Department') {
      return Promise.resolve({ data: overrides.departments ?? departmentRows })
    }
    return Promise.reject(new Error('unexpected entity type ' + params.type))
  })
}

function mockApiGet(overrides: { categories?: Array<{ id: string; name: string }> } = {}) {
  mocks.apiGet.mockImplementation((url: string) => {
    if (url === '/categories') {
      return Promise.resolve({ data: overrides.categories ?? [{ id: 'cat-1', name: '差旅' }] })
    }
    return Promise.reject(new Error('unexpected url ' + url))
  })
}

describe('ImpactPanel', () => {
  beforeEach(() => {
    mocks.impact.mockReset()
    mocks.impact.mockResolvedValue({ data: emptyImpact })
    mocks.entities.mockReset()
    mocks.apiGet.mockReset()
    mockEntities()
    mockApiGet()
  })

  it('loads active approval rules into the rule dropdown', async () => {
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    expect(mocks.entities).toHaveBeenCalledWith({ type: 'ApprovalRule' })
    const options = wrapper.find('select[aria-label="规则"]').findAll('option')
    expect(options.map((o) => o.text())).toContain('小额 (0 - 5000)')
    expect(options.map((o) => o.text())).not.toContain('大额') // isActive: false 被过滤
  })

  it('renders a rule without amount bounds by name only', async () => {
    mockEntities({ rules: [{ uri: 'https://sse.local/rule/rule-9', properties: { name: '无区间规则' } }] })
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    const options = wrapper.find('select[aria-label="规则"]').findAll('option')
    expect(options.map((o) => o.text())).toContain('无区间规则')
  })

  it('selecting a rule sends rule_id as the rule local name', async () => {
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    await wrapper.find('select[aria-label="规则"]').setValue('rule-1')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.impact).toHaveBeenCalledWith({ rule_id: 'rule-1' })
  })

  it('submits an empty body when no rule is selected', async () => {
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.impact).toHaveBeenCalledWith({})
  })

  it('keeps the form working when the rule list fails to load', async () => {
    mocks.entities.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    const options = wrapper.find('select[aria-label="规则"]').findAll('option')
    expect(options).toHaveLength(1) // 仅占位项
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.impact).toHaveBeenCalledWith({})
  })

  it('shows the backend error message when impact is rejected (503/4xx contract)', async () => {
    mocks.impact.mockRejectedValueOnce({ response: { data: { error: { message: '本体服务未启用' } } } })
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('本体服务未启用')
  })

  it('loads departments into the department dropdown by name', async () => {
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    expect(mocks.entities).toHaveBeenCalledWith({ type: 'Department' })
    const options = wrapper.find('select[aria-label="部门"]').findAll('option')
    expect(options.map((o) => o.text())).toContain('研发')
  })

  it('selecting a department sends the department name', async () => {
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    await wrapper.find('select[aria-label="部门"]').setValue('研发')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.impact).toHaveBeenCalledWith({ department: '研发' })
  })

  it('loads categories from /categories and shows names without ids', async () => {
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    expect(mocks.apiGet).toHaveBeenCalledWith('/categories')
    const select = wrapper.find('select[aria-label="费用类别"]')
    const options = select.findAll('option')
    expect(options.map((o) => o.text())).toContain('差旅')
    expect(select.text()).not.toContain('cat-1')
    await select.setValue('cat-1')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.impact).toHaveBeenCalledWith({ category_id: 'cat-1' })
  })

  it('keeps the form working when /categories fails to load', async () => {
    mocks.apiGet.mockRejectedValueOnce(new Error('boom')) // 消耗 /categories 分支
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    const options = wrapper.find('select[aria-label="费用类别"]').findAll('option')
    expect(options).toHaveLength(1) // 仅占位项
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.impact).toHaveBeenCalledWith({})
  })

  it('sends min_amount and max_amount when the range inputs are filled', async () => {
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    await wrapper.find('input[aria-label="金额下限"]').setValue('1000')
    await wrapper.find('input[aria-label="金额上限"]').setValue('5000')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.impact).toHaveBeenCalledWith({ min_amount: 1000, max_amount: 5000 })
  })

  it('disables the amount-delta input when no rule is selected', async () => {
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    expect((wrapper.find('input[aria-label="金额平移"]').element as HTMLInputElement).disabled).toBe(true)
  })

  it('enables and sends amount_delta when a rule is selected', async () => {
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    await wrapper.find('select[aria-label="规则"]').setValue('rule-1')
    const delta = wrapper.find('input[aria-label="金额平移"]')
    expect((delta.element as HTMLInputElement).disabled).toBe(false)
    await delta.setValue('500')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.impact).toHaveBeenCalledWith({ rule_id: 'rule-1', amount_delta: 500 })
  })

  it('drops amount_delta from the payload when the rule is deselected afterwards', async () => {
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    await wrapper.find('select[aria-label="规则"]').setValue('rule-1')
    await wrapper.find('input[aria-label="金额平移"]').setValue('500')
    await wrapper.find('select[aria-label="规则"]').setValue('')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.impact).toHaveBeenCalledWith({})
  })

  it('shows the plain-language summary for a hypothetical result', async () => {
    mocks.impact.mockResolvedValueOnce({ data: { ...emptyImpact, counts: { reports: 3, people: 2, pending: 1 }, hypothetical: true } })
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('.plain-summary').text()).toBe('模拟结果:影响 3 张报销单、2 人,其中 1 张待审批')
  })

  it('shows the current-state summary when nothing is simulated', async () => {
    mocks.impact.mockResolvedValueOnce({ data: { ...emptyImpact, counts: { reports: 5, people: 4, pending: 0 } } })
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('.plain-summary').text()).toBe('当前条件下共 5 张报销单、4 人')
  })

  it('replaces the raw category id in the reason column with the category name', async () => {
    mocks.impact.mockResolvedValueOnce({ data: {
      ...emptyImpact,
      counts: { reports: 1, people: 0, pending: 1 },
      affected_reports: [{ uri: 'https://sse.local/report/RE-1', serialNo: 'RE-1', amount: 100, status: 'pending', reason: '类别 cat-1；金额 100 落在 [0, 5000)' }],
    } })
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    await wrapper.find('select[aria-label="费用类别"]').setValue('cat-1')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('.result-table .reason').text()).toContain('类别 差旅')
    expect(wrapper.find('.result-table .reason').text()).not.toContain('cat-1')
  })

  it('disables the submit button while an impact run is in flight', async () => {
    let resolveImpact!: (value: unknown) => void
    mocks.impact.mockImplementationOnce(() => new Promise((resolve) => { resolveImpact = resolve }))
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    await wrapper.find('form').trigger('submit')
    expect((wrapper.find('button[type="submit"]').element as HTMLButtonElement).disabled).toBe(true)
    resolveImpact({ data: emptyImpact })
    await flushPromises()
    expect((wrapper.find('button[type="submit"]').element as HTMLButtonElement).disabled).toBe(false)
  })
})
