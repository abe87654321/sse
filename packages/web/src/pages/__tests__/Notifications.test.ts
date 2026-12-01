import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  push: vi.fn(),
}))

vi.mock('../../api/index', () => ({
  default: {
    get: mocks.get,
    put: mocks.put,
  },
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mocks.push }),
}))

import Notifications from '../Notifications.vue'

const approvedNotif = {
  id: 'n1', type: 'approved', title: '报销单已通过', body: 'x', report_id: 'r1',
  read_at: null, created_at: new Date().toISOString(),
}
const reminderNotif = {
  id: 'n2', type: 'approval_reminder', title: '待审批提醒', body: 'y', report_id: 'r2',
  read_at: null, created_at: new Date().toISOString(),
}
const broadcastNotif = {
  id: 'n3', type: 'broadcast', title: '公告', body: 'z', report_id: null,
  read_at: null, created_at: new Date().toISOString(),
}

function mountPage(list: any[]) {
  mocks.get.mockImplementation((url: string) => {
    if (url === '/notifications') return Promise.resolve({ data: { results: list } })
    return Promise.resolve({ data: { count: list.length } })
  })
  mocks.put.mockResolvedValue({ data: {} })
  return mount(Notifications)
}

beforeEach(() => {
  mocks.get.mockReset()
  mocks.put.mockReset()
  mocks.push.mockReset()
})

describe('Notifications deep links', () => {
  it('opens the expense for an applicant notification', async () => {
    const wrapper = mountPage([approvedNotif])
    await flushPromises()

    await wrapper.find('.notification-item').trigger('click')
    await flushPromises()

    expect(mocks.put).toHaveBeenCalledWith('/notifications/n1/read')
    expect(mocks.push).toHaveBeenCalledWith('/expenses/r1')
  })

  it('opens the approval view for an approver notification', async () => {
    const wrapper = mountPage([reminderNotif])
    await flushPromises()

    await wrapper.find('.notification-item').trigger('click')
    await flushPromises()

    expect(mocks.push).toHaveBeenCalledWith('/approvals/r2')
  })

  it('does not navigate when the notification has no report', async () => {
    const wrapper = mountPage([broadcastNotif])
    await flushPromises()

    await wrapper.find('.notification-item').trigger('click')
    await flushPromises()

    expect(mocks.push).not.toHaveBeenCalled()
  })
})
