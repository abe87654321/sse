<template>
  <div class="page">
    <h2 class="font-heading page-title">审计日志</h2>

    <div class="card filters">
      <input v-model="filters.source" class="input" placeholder="来源 source" />
      <input v-model="filters.action" class="input" placeholder="动作 action" />
      <input v-model="filters.actorId" class="input" placeholder="操作人 ID" />
      <select v-model="filters.outcome" class="input">
        <option value="">全部结果</option>
        <option value="success">成功</option>
        <option value="failure">失败</option>
        <option value="denied">拒绝</option>
      </select>
      <input v-model="filters.entityType" class="input" placeholder="对象类型" />
      <input v-model="filters.entityId" class="input" placeholder="对象 ID" />
      <input v-model="filters.from" class="input" type="date" aria-label="开始时间" />
      <input v-model="filters.to" class="input" type="date" aria-label="结束时间" />
      <button class="btn-primary btn-sm" @click="search">查询</button>
    </div>

    <div class="card">
      <div v-if="loading" class="no-data">加载中…</div>
      <div v-else-if="items.length === 0" class="no-data">暂无审计事件</div>
      <table v-else class="data-table">
        <thead>
          <tr>
            <th>时间</th>
            <th>操作人</th>
            <th>来源 / 动作</th>
            <th>对象</th>
            <th>结果</th>
            <th>IP</th>
            <th>详情</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in items" :key="item.id">
            <td class="nowrap">{{ formatTime(item.occurredAt) }}</td>
            <td>
              <div>{{ item.actorId || '-' }}</div>
              <div class="muted">{{ item.actorRole || item.actorType }}</div>
            </td>
            <td>
              <div class="mono">{{ item.source }}</div>
              <div class="muted">{{ item.action }}</div>
            </td>
            <td>
              <div>{{ item.entityType || '-' }}</div>
              <div class="mono muted">{{ item.entityId || '' }}</div>
            </td>
            <td><span class="badge" :class="outcomeClass(item.outcome)">{{ outcomeLabel(item.outcome) }}</span></td>
            <td class="mono">{{ item.ip || '-' }}</td>
            <td>
              <details v-if="hasDetails(item.details)">
                <summary class="table-link">查看</summary>
                <pre class="details mono">{{ pretty(item.details) }}</pre>
              </details>
              <span v-else class="muted">-</span>
            </td>
          </tr>
        </tbody>
      </table>

      <div class="pager">
        <button class="btn-secondary btn-sm" :disabled="offset === 0" @click="prev">上一页</button>
        <span>共 {{ total }} 条</span>
        <button class="btn-secondary btn-sm" :disabled="offset + limit >= total" @click="next">下一页</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import api from '../api/index'

interface AuditEvent {
  id: string
  occurredAt: string
  actorType?: string
  actorId?: string | null
  actorRole?: string | null
  source: string
  action: string
  entityType?: string | null
  entityId?: string | null
  outcome: string
  ip?: string | null
  details?: Record<string, unknown>
}

const items = ref<AuditEvent[]>([])
const total = ref(0)
const limit = 20
const offset = ref(0)
const loading = ref(true)

const filters = reactive({
  source: '',
  action: '',
  actorId: '',
  outcome: '',
  entityType: '',
  entityId: '',
  from: '',
  to: '',
})

const OUTCOME_LABELS: Record<string, string> = {
  success: '成功',
  failure: '失败',
  denied: '拒绝',
}

function outcomeLabel(outcome: string): string {
  return OUTCOME_LABELS[outcome] || outcome
}

function outcomeClass(outcome: string): string {
  if (outcome === 'failure') return 'badge-danger'
  if (outcome === 'denied') return 'badge-warning'
  return 'badge-success'
}

function formatTime(value: string): string {
  if (!value) return '-'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function hasDetails(details?: Record<string, unknown>): boolean {
  return !!details && Object.keys(details).length > 0
}

function pretty(details?: Record<string, unknown>): string {
  try {
    return JSON.stringify(details, null, 2)
  } catch {
    return String(details)
  }
}

async function load() {
  loading.value = true
  try {
    const params: Record<string, any> = { limit, offset: offset.value }
    if (filters.source) params.source = filters.source
    if (filters.action) params.action = filters.action
    if (filters.actorId) params.actorId = filters.actorId
    if (filters.outcome) params.outcome = filters.outcome
    if (filters.entityType) params.entityType = filters.entityType
    if (filters.entityId) params.entityId = filters.entityId
    if (filters.from) params.from = `${filters.from}T00:00:00`
    if (filters.to) params.to = `${filters.to}T23:59:59.999`
    const res = await api.get('/audit/events', { params })
    items.value = res.data.items || []
    total.value = res.data.total || 0
  } catch {
    items.value = []
    total.value = 0
  } finally {
    loading.value = false
  }
}

function search() {
  offset.value = 0
  load()
}

function prev() {
  offset.value = Math.max(offset.value - limit, 0)
  load()
}

function next() {
  offset.value += limit
  load()
}

onMounted(load)
</script>

<style scoped>
.page-title { font-size: 1.2rem; margin-bottom: 16px; }
.filters { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 16px; }
.filters .input { max-width: 180px; }
.no-data { font-size: 0.85rem; color: var(--text-muted); padding: 24px 0; text-align: center; }
.mono { font-family: monospace; font-size: 0.78rem; }
.muted { color: var(--text-muted); font-size: 0.76rem; }
.nowrap { white-space: nowrap; }
.details { margin-top: 6px; max-width: 380px; max-height: 260px; overflow: auto; background: var(--bg-hover); padding: 8px; border-radius: 6px; }
.pager { display: flex; justify-content: flex-end; align-items: center; gap: 12px; margin-top: 12px; font-size: 0.8rem; color: var(--text-muted); }
</style>
