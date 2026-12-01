import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import PolicyCheckList from '../PolicyCheckList.vue'

describe('PolicyCheckList', () => {
  it('shows pass with no checks', () => {
    const wrapper = mount(PolicyCheckList, { props: { status: 'pass', checks: [] } })
    expect(wrapper.text()).toContain('通过')
    expect(wrapper.text()).toContain('未发现政策问题')
  })

  it('lists blocking checks with their version', () => {
    const wrapper = mount(PolicyCheckList, {
      props: {
        status: 'blocked',
        checks: [
          { code: 'single_limit', label: '单笔上限', severity: 'blocking', message: '单笔金额 ¥5000.00 超过上限 ¥3000.00', policyVersion: 2 },
        ],
        policyVersions: [{ policyId: 'p123456789', version: 2 }],
      },
    })
    expect(wrapper.text()).toContain('1 项阻断')
    expect(wrapper.text()).toContain('单笔上限')
    expect(wrapper.text()).toContain('v2')
  })

  it('shows warning count', () => {
    const wrapper = mount(PolicyCheckList, {
      props: {
        status: 'warning',
        checks: [
          { code: 'per_diem', label: '每日上限', severity: 'warning', message: '超限' },
        ],
      },
    })
    expect(wrapper.text()).toContain('1 项提醒')
  })

  it('shows the degraded hint', () => {
    const wrapper = mount(PolicyCheckList, { props: { status: 'pass', checks: [], degraded: true } })
    expect(wrapper.text()).toContain('政策检查暂不可用')
  })
})
