import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const getMock = vi.hoisted(() => vi.fn())

vi.mock('../../api/index', () => ({
  default: { get: getMock },
}))

import AuditLog from '../AuditLog.vue'

function rows() {
  return [
    {
      id: 'e1',
      occurredAt: '2026-11-29T10:00:00.000Z',
      actorType: 'user',
      actorId: 'u1',
      actorRole: 'finance',
      source: 'auth',
      action: 'login.success',
      entityType: 'user',
      entityId: 'u1',
      outcome: 'success',
      ip: '127.0.0.1',
      details: { reason: 'ok' },
    },
    {
      id: 'e2',
      occurredAt: '2026-11-29T10:05:00.000Z',
      actorType: 'system',
      actorId: null,
      actorRole: null,
      source: 'scim',
      action: 'scim.sync',
      entityType: 'user',
      entityId: 'u2',
      outcome: 'denied',
      ip: null,
      details: {},
    },
  ]
}

beforeEach(() => {
  getMock.mockReset()
  getMock.mockResolvedValue({ data: { items: rows(), total: 2, limit: 20, offset: 0 } })
})

describe('AuditLog page', () => {
  it('loads audit events for the current page', async () => {
    const wrapper = mount(AuditLog)
    await flushPromises()

    expect(getMock).toHaveBeenCalledWith('/audit/events', {
      params: { limit: 20, offset: 0 },
    })
    expect(wrapper.text()).toContain('login.success')
    expect(wrapper.text()).toContain('scim.sync')
    expect(wrapper.text()).toContain('共 2 条')
  })

  it('passes filters to the API when searching', async () => {
    const wrapper = mount(AuditLog)
    await flushPromises()

    const inputs = wrapper.findAll('input')
    await inputs[0].setValue('auth')
    await inputs[1].setValue('login.failure')
    await wrapper.find('select').setValue('failure')
    await wrapper.find('button').trigger('click')
    await flushPromises()

    expect(getMock).toHaveBeenLastCalledWith('/audit/events', {
      params: {
        limit: 20,
        offset: 0,
        source: 'auth',
        action: 'login.failure',
        outcome: 'failure',
      },
    })
  })

  it('shows an empty state when no events match', async () => {
    getMock.mockResolvedValue({ data: { items: [], total: 0, limit: 20, offset: 0 } })
    const wrapper = mount(AuditLog)
    await flushPromises()

    expect(wrapper.text()).toContain('暂无审计事件')
  })
})
