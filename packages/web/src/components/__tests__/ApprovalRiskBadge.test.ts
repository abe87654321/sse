import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ApprovalRiskBadge from '../ApprovalRiskBadge.vue'

describe('ApprovalRiskBadge', () => {
  it('shows 正常 for green', () => {
    expect(mount(ApprovalRiskBadge, { props: { risk: 'green' } }).text()).toBe('正常')
  })

  it('shows 注意 for yellow', () => {
    expect(mount(ApprovalRiskBadge, { props: { risk: 'yellow' } }).text()).toBe('注意')
  })

  it('shows 风险 for red', () => {
    expect(mount(ApprovalRiskBadge, { props: { risk: 'red' } }).text()).toBe('风险')
  })
})
