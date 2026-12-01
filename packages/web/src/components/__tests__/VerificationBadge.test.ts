import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import VerificationBadge from '../VerificationBadge.vue'

describe('VerificationBadge', () => {
  it('shows 核对中 when there is no risk yet', () => {
    expect(mount(VerificationBadge).text()).toBe('核对中')
  })

  it('shows 通过 for pass', () => {
    expect(mount(VerificationBadge, { props: { risk: 'pass' } }).text()).toBe('通过')
  })

  it('shows the warning count', () => {
    expect(mount(VerificationBadge, { props: { risk: 'warning', count: 2 } }).text()).toBe('2 项提醒')
  })

  it('shows a blocking badge', () => {
    expect(mount(VerificationBadge, { props: { risk: 'blocked' } }).text()).toBe('1 项阻断')
  })

  it('shows 未识别 for unverified', () => {
    expect(mount(VerificationBadge, { props: { risk: 'unverified' } }).text()).toBe('未识别')
  })
})
