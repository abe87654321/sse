<template>
  <div class="page">
    <div class="page-head">
      <h2 class="font-heading page-title">MCP 密钥</h2>
      <button class="btn-primary btn-sm" @click="openCreate">新建密钥</button>
    </div>

    <div class="card">
      <div v-if="loading" class="no-data">加载中…</div>
      <div v-else-if="keys.length === 0" class="no-data">暂无密钥</div>
      <table v-else class="data-table">
        <thead>
          <tr>
            <th>名称</th>
            <th>绑定用户</th>
            <th>状态</th>
            <th>过期时间</th>
            <th>最近使用</th>
            <th>创建时间</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="k in keys" :key="k.id">
            <td>{{ k.name || '-' }}</td>
            <td>
              <div>{{ k.userName || k.userId }}</div>
              <div class="muted">{{ roleLabel(k.userRole) }}</div>
            </td>
            <td><span class="badge" :class="statusClass(k.status)">{{ statusLabel(k.status) }}</span></td>
            <td class="nowrap">{{ k.expiresAt ? formatTime(k.expiresAt) : '永不过期' }}</td>
            <td class="nowrap">{{ k.lastUsedAt ? formatTime(k.lastUsedAt) : '从未使用' }}</td>
            <td class="nowrap">{{ formatTime(k.createdAt) }}</td>
            <td class="actions">
              <button class="table-link" :disabled="k.status === 'revoked'" @click="rotate(k)">轮换</button>
              <button
                class="table-link danger"
                :disabled="k.status === 'revoked'"
                @click="revoke(k)"
              >吊销</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="showCreate" class="modal" role="dialog" aria-modal="true" aria-label="新建密钥">
      <div class="modal-card">
        <h3>新建 MCP 密钥</h3>
        <label class="field">
          <span>绑定用户</span>
          <select v-model="form.userId">
            <option value="" disabled>请选择用户</option>
            <option v-for="u in users" :key="u.id" :value="u.id">
              {{ u.name }}（{{ roleLabel(u.role) }}）
            </option>
          </select>
        </label>
        <label class="field">
          <span>名称</span>
          <input v-model="form.name" placeholder="例如：报表系统" />
        </label>
        <label class="field">
          <span>过期时间（可选）</span>
          <input v-model="form.expiresAt" type="datetime-local" />
        </label>
        <p v-if="formError" class="error">{{ formError }}</p>
        <div class="modal-actions">
          <button class="btn-secondary btn-sm" @click="showCreate = false">取消</button>
          <button class="btn-primary btn-sm" :disabled="creating" @click="create">
            {{ creating ? '创建中…' : '创建' }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="revealed" class="modal" role="dialog" aria-modal="true" aria-label="新密钥">
      <div class="modal-card">
        <h3>密钥已生成</h3>
        <p class="muted">请立即复制保存，此密钥只会显示一次。</p>
        <div class="key-box">
          <code>{{ revealed }}</code>
          <button class="btn-secondary btn-sm" @click="copyKey">复制</button>
        </div>
        <div class="modal-actions">
          <button class="btn-primary btn-sm" @click="revealed = ''">我已保存</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import api from '../api/index'

interface McpKey {
  id: string
  name?: string
  userId: string
  userName?: string
  userRole?: string
  status: 'active' | 'expired' | 'revoked' | string
  expiresAt?: string | null
  lastUsedAt?: string | null
  createdAt?: string | null
}

interface UserOption {
  id: string
  name: string
  role: string
  status?: string
}

const keys = ref<McpKey[]>([])
const users = ref<UserOption[]>([])
const loading = ref(true)
const showCreate = ref(false)
const creating = ref(false)
const revealed = ref('')
const formError = ref('')

const form = reactive({ userId: '', name: '', expiresAt: '' })

const ROLE_LABELS: Record<string, string> = {
  admin: '管理员',
  dept_approver: '部门审批人',
  finance: '财务',
  auditor: '审计员',
  employee: '员工',
}

function roleLabel(role?: string): string {
  return role ? ROLE_LABELS[role] || role : '-'
}

const STATUS_LABELS: Record<string, string> = {
  active: '启用',
  expired: '已过期',
  revoked: '已吊销',
}

function statusLabel(status: string): string {
  return STATUS_LABELS[status] || status
}

function statusClass(status: string): string {
  if (status === 'active') return 'badge-approved'
  if (status === 'expired') return 'badge-pending'
  return 'badge-draft'
}

function formatTime(value?: string | null): string {
  if (!value) return '-'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

async function load() {
  loading.value = true
  try {
    const res = await api.get('/admin/mcp-keys')
    keys.value = res.data || []
  } catch {
    keys.value = []
  } finally {
    loading.value = false
  }
}

async function loadUsers() {
  try {
    const res = await api.get('/admin/users')
    users.value = (res.data || []).filter((u: UserOption) => !u.status || u.status === 'active')
  } catch {
    users.value = []
  }
}

function openCreate() {
  form.userId = ''
  form.name = ''
  form.expiresAt = ''
  formError.value = ''
  showCreate.value = true
}

async function create() {
  formError.value = ''
  if (!form.userId) {
    formError.value = '请选择绑定用户'
    return
  }
  creating.value = true
  try {
    const payload: Record<string, any> = { userId: form.userId }
    if (form.name.trim()) payload.name = form.name.trim()
    if (form.expiresAt) payload.expiresAt = new Date(form.expiresAt).toISOString()
    const res = await api.post('/admin/mcp-keys', payload)
    showCreate.value = false
    revealed.value = res.data?.key || ''
    await load()
  } catch (e: any) {
    formError.value = e?.response?.data?.error?.message || '创建失败'
  } finally {
    creating.value = false
  }
}

async function revoke(k: McpKey) {
  if (!confirm(`确认吊销密钥「${k.name || k.id}」？吊销后客户端将无法再使用。`)) return
  try {
    await api.post(`/admin/mcp-keys/${k.id}/revoke`)
    await load()
  } catch (e: any) {
    alert(e?.response?.data?.error?.message || '吊销失败')
  }
}

async function rotate(k: McpKey) {
  if (!confirm(`轮换密钥「${k.name || k.id}」？旧密钥会立即吊销。`)) return
  try {
    const res = await api.post(`/admin/mcp-keys/${k.id}/rotate`)
    revealed.value = res.data?.key || ''
    await load()
  } catch (e: any) {
    alert(e?.response?.data?.error?.message || '轮换失败')
  }
}

async function copyKey() {
  try {
    await navigator.clipboard.writeText(revealed.value)
  } catch {
    /* clipboard may be unavailable outside HTTPS */
  }
}

onMounted(async () => {
  await Promise.all([load(), loadUsers()])
})
</script>

<style scoped>
.page-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
.page-title { font-size: 1.2rem; }
.card { padding: 16px; }
.no-data { font-size: 0.85rem; color: var(--text-muted); padding: 24px 0; text-align: center; }
.muted { color: var(--text-muted); font-size: 0.76rem; }
.nowrap { white-space: nowrap; }
.actions { display: flex; gap: 10px; }
.table-link.danger { color: var(--danger, #e5484d); }
.table-link:disabled { opacity: 0.4; cursor: not-allowed; }
.modal { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 50; }
.modal-card { background: var(--bg-card); border-radius: var(--radius-lg); padding: 24px; width: 100%; max-width: 440px; display: flex; flex-direction: column; gap: 14px; }
.modal-card h3 { font-size: 1rem; }
.field { display: flex; flex-direction: column; gap: 6px; font-size: 0.85rem; }
.field input, .field select { padding: 8px 10px; border: 1px solid var(--border-light); border-radius: var(--radius-md); background: var(--bg-card); }
.error { color: var(--danger, #e5484d); font-size: 0.8rem; }
.modal-actions { display: flex; justify-content: flex-end; gap: 10px; }
.key-box { display: flex; align-items: center; gap: 10px; background: var(--bg-hover); padding: 10px; border-radius: var(--radius-md); }
.key-box code { flex: 1; font-family: monospace; font-size: 0.8rem; word-break: break-all; }
</style>
