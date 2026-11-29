import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))

vi.mock('../../api/index', () => ({
  default: { get: mocks.get, post: mocks.post },
}))

import AdminMcpKeys from '../AdminMcpKeys.vue'

const keyRow = {
  id: 'k1',
  name: 'CI Key',
  userId: 'u1',
  userName: '张三',
  userRole: 'employee',
  status: 'active',
  expiresAt: null,
  lastUsedAt: null,
  createdAt: '2026-11-29T00:00:00.000Z',
}

function arrangeGet() {
  mocks.get.mockImplementation((url: string) => {
    if (url === '/admin/users') {
      return Promise.resolve({ data: [{ id: 'u1', name: '张三', role: 'employee', status: 'active' }] })
    }
    return Promise.resolve({ data: [keyRow] })
  })
}

beforeEach(() => {
  mocks.get.mockReset()
  mocks.post.mockReset()
  arrangeGet()
})

describe('AdminMcpKeys page', () => {
  it('lists existing keys', async () => {
    const wrapper = mount(AdminMcpKeys)
    await flushPromises()

    expect(mocks.get).toHaveBeenCalledWith('/admin/mcp-keys')
    expect(wrapper.text()).toContain('CI Key')
    expect(wrapper.text()).toContain('张三')
    expect(wrapper.text()).toContain('启用')
  })

  it('creates a key and reveals the plaintext once', async () => {
    mocks.post.mockResolvedValue({ data: { id: 'k2', key: 'mcp_abc' } })
    const wrapper = mount(AdminMcpKeys)
    await flushPromises()

    await wrapper.find('.page-head button').trigger('click')
    await wrapper.find('select').setValue('u1')
    const inputs = wrapper.findAll('.modal input')
    await inputs[0].setValue('报表系统')

    const createBtn = wrapper.findAll('button').find((b) => b.text() === '创建')!
    await createBtn.trigger('click')
    await flushPromises()

    expect(mocks.post).toHaveBeenCalledWith('/admin/mcp-keys', { userId: 'u1', name: '报表系统' })
    expect(wrapper.text()).toContain('mcp_abc')
  })

  it('revokes a key after confirmation', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    mocks.post.mockResolvedValue({ data: { message: '已吊销' } })
    const wrapper = mount(AdminMcpKeys)
    await flushPromises()

    const revokeBtn = wrapper.findAll('button').find((b) => b.text() === '吊销')!
    await revokeBtn.trigger('click')
    await flushPromises()

    expect(mocks.post).toHaveBeenCalledWith('/admin/mcp-keys/k1/revoke')
  })
})
