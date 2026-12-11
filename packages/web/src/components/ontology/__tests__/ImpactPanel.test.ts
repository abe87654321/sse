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

function mockEntities(overrides: { rules?: typeof ruleRows } = {}) {
  mocks.entities.mockImplementation((params: { type?: string }) => {
    if (params.type === 'ApprovalRule') {
      return Promise.resolve({ data: overrides.rules ?? ruleRows })
    }
    return Promise.reject(new Error('unexpected entity type ' + params.type))
  })
}

describe('ImpactPanel', () => {
  beforeEach(() => {
    mocks.impact.mockReset()
    mocks.impact.mockResolvedValue({ data: emptyImpact })
    mocks.entities.mockReset()
    mocks.apiGet.mockReset()
    mockEntities()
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
})
