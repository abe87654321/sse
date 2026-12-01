<template>
  <div class="approvals-page">
    <div class="page-header">
      <h2 class="page-header-title">审批管理</h2>
    </div>

    <div v-if="message" class="toast" :class="`toast-${messageType}`">{{ message }}</div>

    <div v-if="ackDialogItem" class="ack-overlay" @click.self="cancelAck">
      <div class="ack-dialog" data-test="ack-dialog">
        <h3>{{ ackBlocked ? '核对阻断' : 'AI 核对提示' }}</h3>
        <p class="ack-text">{{ ackMessage }}</p>
        <VerificationDiff v-if="ackChecks.length" :checks="ackChecks" data-test="ack-diff" />
        <label v-if="!ackBlocked" class="ack-check">
          <input type="checkbox" v-model="ackChecked" />
          我已核对 AI 核对差异并确认继续审批
        </label>
        <div class="ack-actions">
          <button class="btn-secondary btn-sm" @click="cancelAck">{{ ackBlocked ? '关闭' : '取消' }}</button>
          <button
            v-if="!ackBlocked"
            class="btn-primary btn-sm"
            :disabled="!ackChecked || !!acting"
            @click="confirmApprove"
          >
            确认审批通过
          </button>
        </div>
      </div>
    </div>

    <div class="card filter-bar">
      <select v-model="filters.risk" data-test="filter-risk" @change="fetchApprovals">
        <option value="">全部风险</option>
        <option value="red">风险</option>
        <option value="yellow">注意</option>
        <option value="green">正常</option>
      </select>
      <input v-model="filters.department" placeholder="部门" @change="fetchApprovals" />
      <input v-model="filters.amountMin" type="number" placeholder="最低金额" @change="fetchApprovals" />
      <input v-model="filters.amountMax" type="number" placeholder="最高金额" @change="fetchApprovals" />
      <label class="filter-check">
        <input type="checkbox" v-model="filters.waiting48" @change="fetchApprovals" />
        等待 &gt; 48h
      </label>
      <select v-model="filters.sort" @change="fetchApprovals">
        <option value="">默认排序</option>
        <option value="oldest">最久优先</option>
        <option value="amount">金额从高到低</option>
        <option value="risk">风险优先</option>
      </select>
    </div>

    <div v-if="batchMode && approvals.length > 0" class="card batch-bar" data-test="batch-bar">
      <button class="btn-secondary btn-sm" @click="selectAll">全选</button>
      <button class="btn-secondary btn-sm" @click="invertSelection">反选</button>
      <button class="btn-secondary btn-sm" @click="clearSelection">清空</button>
      <span class="batch-count">已选 {{ selected.length }}</span>
      <label class="filter-check">
        <input type="checkbox" v-model="batchAck" />
        已核对差异
      </label>
      <button
        class="btn-primary btn-sm"
        data-test="batch-approve"
        :disabled="!selected.length || batchActing"
        @click="runBatch('approve')"
      >批量通过</button>
      <button
        class="btn-danger btn-sm"
        :disabled="!selected.length || batchActing"
        @click="showBatchReject = !showBatchReject"
      >批量驳回</button>
      <div v-if="showBatchReject" class="batch-reject">
        <input v-model="batchComment" placeholder="批量驳回原因" data-test="batch-comment" />
        <button class="btn-danger btn-sm" @click="runBatch('reject')">确认驳回</button>
      </div>
    </div>

    <div v-if="batchSummary" class="card batch-summary" data-test="batch-summary">{{ batchSummary }}</div>

    <div v-if="loading" class="card">
      <div class="empty-state">
        <div class="empty-state-text">加载中...</div>
      </div>
    </div>

    <div v-else-if="approvals.length > 0" class="approval-list">
      <div class="card approval-card" v-for="item in approvals" :key="item.id">
        <input
          v-if="batchMode"
          type="checkbox"
          class="row-select"
          :checked="isSelected(item.id)"
          @change="toggleSelection(item.id)"
          @click.stop
        />
        <div class="approval-main" @click="$router.push(`/approvals/${item.reportId}`)">
          <div class="avatar avatar-orange" style="width:42px;height:42px;">{{ (item.applicantName || '?')[0] }}</div>
          <div class="approval-info">
            <div class="approval-header">
              <span class="approval-title">{{ item.title }}</span>
              <ApprovalRiskBadge v-if="item.risk" :risk="item.risk" />
              <span class="badge" :class="`badge-${item.status || 'pending'}`">{{ statusLabels[item.status || 'pending'] }}</span>
            </div>
            <div class="approval-meta">
              <span>{{ item.applicantName }}</span>
              <span class="dot-sep">·</span>
              <span>&#165;{{ (item.totalAmount || 0).toLocaleString() }}</span>
              <span class="dot-sep">·</span>
              <span>{{ item.department }}</span>
              <span v-if="item.waitingHours !== undefined" class="dot-sep">·</span>
              <span v-if="item.waitingHours !== undefined">等待 {{ item.waitingHours }}h</span>
            </div>
            <div v-if="reasonLabel(item)" class="approval-reason">{{ reasonLabel(item) }}</div>
          </div>
        </div>
        <div class="approval-actions">
          <button
            v-if="item.risk !== 'red'"
            class="btn-primary btn-sm"
            :disabled="acting === item.id"
            @click.stop="handleApprove(item)"
            style="background: linear-gradient(135deg, var(--accent-mint), #69db7c);"
          >{{ acting === item.id ? '处理中...' : '通过' }}</button>
          <button
            v-else
            class="btn-secondary btn-sm"
            @click.stop="$router.push(`/approvals/${item.reportId}`)"
          >查看</button>
          <button
            class="btn-danger btn-sm"
            :disabled="acting === item.id"
            @click.stop="handleReject(item)"
          >
            <template v-if="showRejectForm === item.id">确认</template>
            <template v-else>{{ acting === item.id ? '处理中...' : '驳回' }}</template>
          </button>
        </div>
        <div v-if="showRejectForm === item.id" class="reject-form" @click.stop>
          <textarea v-model="rejectComment" placeholder="请输入驳回原因" rows="2" class="form-textarea"></textarea>
          <div class="reject-form-actions">
            <button class="btn-secondary btn-sm" @click="showRejectForm = ''">取消</button>
            <button class="btn-danger btn-sm" @click="confirmReject(item)">确认驳回</button>
          </div>
        </div>
      </div>
    </div>

    <div v-else class="card">
      <div class="empty-state">
        <div class="empty-state-icon">&#9989;</div>
        <div class="empty-state-text">暂无待审批项</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue'
import api from '../api/index'
import VerificationDiff from '../components/VerificationDiff.vue'
import ApprovalRiskBadge from '../components/ApprovalRiskBadge.vue'

interface RiskReason { code: string; label: string; severity?: string }

interface ApprovalItem {
  id: string
  reportId: string
  step: number
  approverId: string
  stepStartedAt: string
  result: string
  comment?: string
  approvedAt?: string
  serialNo: string
  title: string
  totalAmount: number
  userId: string
  applicantName: string
  department: string
  status?: string
  waitingHours?: number
  risk?: 'green' | 'yellow' | 'red'
  riskReasons?: RiskReason[]
  verificationStatus?: string
}

const statusLabels: Record<string, string> = {
  draft: '草稿', pending: '待审批', approved: '已通过', rejected: '已驳回', paid: '已付款'
}

const batchMode = import.meta.env.VITE_APPROVAL_BATCH === 'true'

const approvals = ref<ApprovalItem[]>([])
const loading = ref(true)
const acting = ref('')
const showRejectForm = ref('')
const rejectComment = ref('')

const filters = reactive({
  risk: '',
  department: '',
  amountMin: '',
  amountMax: '',
  waiting48: false,
  sort: '',
})

const selected = ref<string[]>([])
const batchAck = ref(false)
const batchComment = ref('')
const showBatchReject = ref(false)
const batchActing = ref(false)
const batchSummary = ref('')

const message = ref('')
const messageType = ref<'success' | 'error' | 'warning'>('success')
let messageTimer: ReturnType<typeof setTimeout> | null = null

const ackDialogItem = ref<ApprovalItem | null>(null)
const ackChecked = ref(false)
const ackMessage = ref('')
const ackChecks = ref<any[]>([])
const ackBlocked = ref(false)

function errorMessage(err: any, fallback = '操作失败') {
  return err?.response?.data?.error?.message
    || err?.response?.data?.message
    || fallback
}

function showMessage(text: string, type: 'success' | 'error' | 'warning' = 'success') {
  message.value = text
  messageType.value = type
  if (messageTimer) clearTimeout(messageTimer)
  messageTimer = setTimeout(() => { message.value = '' }, 3000)
}

function reasonLabel(item: ApprovalItem): string {
  const reason = item.riskReasons?.find((r) => r.severity !== 'info') || item.riskReasons?.[0]
  return reason?.label || ''
}

function buildParams(): Record<string, string> {
  const params: Record<string, string> = {}
  if (filters.risk) params.risk = filters.risk
  if (filters.department.trim()) params.department = filters.department.trim()
  if (filters.amountMin !== '' && Number.isFinite(Number(filters.amountMin))) params.amountMin = String(filters.amountMin)
  if (filters.amountMax !== '' && Number.isFinite(Number(filters.amountMax))) params.amountMax = String(filters.amountMax)
  if (filters.waiting48) params.waitingMoreThan = '48'
  if (filters.sort) params.sort = filters.sort
  return params
}

async function fetchApprovals() {
  loading.value = true
  try {
    const res = await api.get('/approvals/pending', { params: buildParams() })
    approvals.value = (res.data || []).map((item: any) => ({
      ...item,
      status: 'pending',
    }))
    selected.value = selected.value.filter((id) => approvals.value.some((a) => a.id === id))
  } catch {
    showMessage('加载审批列表失败', 'error')
  } finally {
    loading.value = false
  }
}

function isSelected(id: string): boolean {
  return selected.value.includes(id)
}

function toggleSelection(id: string) {
  selected.value = isSelected(id)
    ? selected.value.filter((x) => x !== id)
    : [...selected.value, id]
}

function selectAll() {
  selected.value = approvals.value.map((item) => item.id)
}

function invertSelection() {
  const current = new Set(selected.value)
  selected.value = approvals.value.filter((item) => !current.has(item.id)).map((item) => item.id)
}

function clearSelection() {
  selected.value = []
}

async function runBatch(action: 'approve' | 'reject') {
  if (selected.value.length === 0) return
  if (action === 'reject' && !batchComment.value.trim()) {
    showMessage('请填写批量驳回原因', 'warning')
    return
  }
  batchActing.value = true
  try {
    const res = await api.post('/approvals/batch', {
      action,
      ids: selected.value,
      comment: action === 'reject' ? batchComment.value.trim() : undefined,
      acknowledgeVerification: batchAck.value,
    })
    const results = res.data?.results || []
    const okCount = results.filter((r: any) => r.ok).length
    const failed = results.filter((r: any) => !r.ok)
    batchSummary.value = `${okCount} 成功，${failed.length} 失败`
      + (failed.length
        ? `：${failed.map((f: any) => f.message || f.code || '失败').join('；')}`
        : '')
    showMessage(`${okCount} 成功，${failed.length} 失败`, failed.length ? 'warning' : 'success')
    selected.value = []
    batchComment.value = ''
    showBatchReject.value = false
    await fetchApprovals()
  } catch (err: any) {
    showMessage(errorMessage(err, '批量处理失败'), 'error')
  } finally {
    batchActing.value = false
  }
}

async function handleApprove(item: ApprovalItem) {
  await submitApprove(item, false)
}

async function submitApprove(item: ApprovalItem, acknowledgeVerification: boolean) {
  acting.value = item.id
  try {
    await api.post(`/approvals/${item.reportId}/approve`, { acknowledgeVerification })
    ackDialogItem.value = null
    ackChecked.value = false
    ackChecks.value = []
    ackBlocked.value = false
    showMessage('审批通过')
    await fetchApprovals()
  } catch (err: any) {
    if (err?.response?.status === 409) {
      const error = err?.response?.data?.error
      ackDialogItem.value = item
      ackChecked.value = false
      ackMessage.value = error?.message || '该报销单存在核对差异'
      ackChecks.value = error?.details?.checks || []
      ackBlocked.value = error?.code === 'VERIFICATION_BLOCKED'
      return
    }
    showMessage(errorMessage(err), 'error')
  } finally {
    acting.value = ''
  }
}

function confirmApprove() {
  if (!ackDialogItem.value || !ackChecked.value || ackBlocked.value) return
  void submitApprove(ackDialogItem.value, true)
}

function cancelAck() {
  ackDialogItem.value = null
  ackChecked.value = false
  ackChecks.value = []
  ackBlocked.value = false
}

function handleReject(item: ApprovalItem) {
  if (showRejectForm.value === item.id) {
    showRejectForm.value = ''
    return
  }
  showRejectForm.value = item.id
  rejectComment.value = ''
}

async function confirmReject(item: ApprovalItem) {
  if (!rejectComment.value.trim()) {
    showMessage('请填写驳回原因', 'warning')
    return
  }
  acting.value = item.id
  try {
    await api.post(`/approvals/${item.reportId}/reject`, { comment: rejectComment.value })
    showMessage('已驳回')
    await fetchApprovals()
    showRejectForm.value = ''
    rejectComment.value = ''
  } catch (err: any) {
    showMessage(errorMessage(err), 'error')
  } finally {
    acting.value = ''
  }
}

onMounted(fetchApprovals)
</script>

<style scoped>
.approvals-page { max-width: 800px; }
.approval-list { display: flex; flex-direction: column; gap: 12px; }

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  padding: 12px 16px;
}
.filter-bar select,
.filter-bar input {
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg-input);
  color: var(--text-primary);
  font-size: 0.82rem;
}
.filter-bar input[type="number"] { width: 110px; }
.filter-check { display: inline-flex; align-items: center; gap: 6px; font-size: 0.82rem; color: var(--text-secondary); }

.batch-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  padding: 12px 16px;
}
.batch-count { font-size: 0.82rem; color: var(--text-muted); }
.batch-reject { display: flex; gap: 8px; width: 100%; margin-top: 6px; }
.batch-reject input {
  flex: 1;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg-input);
  color: var(--text-primary);
}
.batch-summary { margin-bottom: 12px; padding: 10px 16px; font-size: 0.85rem; color: var(--text-secondary); }

.approval-card {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 18px 22px;
  cursor: default;
  flex-wrap: wrap;
}
.row-select { width: 18px; height: 18px; flex-shrink: 0; }
.approval-main {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 14px;
  cursor: pointer;
}
.approval-info { flex: 1; min-width: 0; }
.approval-header { display: flex; align-items: center; gap: 10px; margin-bottom: 4px; }
.approval-title { font-weight: 600; font-size: 0.95rem; color: var(--text-primary); }
.approval-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 0.8rem;
  color: var(--text-muted);
}
.approval-reason { margin-top: 4px; font-size: 0.8rem; color: var(--accent-orange); }
.dot-sep { color: var(--border); }
.approval-actions { display: flex; gap: 8px; flex-shrink: 0; }

.reject-form {
  width: 100%;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.reject-form .form-textarea {
  width: 100%;
  min-height: 60px;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-tertiary);
  color: var(--text-primary);
  resize: vertical;
  font-size: 0.9rem;
}
.reject-form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}

.toast {
  padding: 10px 16px;
  border-radius: 6px;
  margin-bottom: 12px;
  font-size: 0.9rem;
}
.toast-success { background: rgba(76, 175, 80, 0.15); color: #4caf50; border: 1px solid rgba(76, 175, 80, 0.3); }
.toast-error { background: rgba(244, 67, 54, 0.15); color: #f44336; border: 1px solid rgba(244, 67, 54, 0.3); }
.toast-warning { background: rgba(255, 152, 0, 0.15); color: #ff9800; border: 1px solid rgba(255, 152, 0, 0.3); }

.ack-overlay {
  position: fixed;
  inset: 0;
  background: rgba(45, 36, 32, 0.4);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 200;
}
.ack-dialog {
  background: var(--bg-card);
  border-radius: var(--radius-lg);
  padding: 24px;
  width: 400px;
  max-width: 90vw;
}
.ack-dialog h3 { margin-bottom: 12px; font-size: 1.1rem; }
.ack-text { color: var(--text-secondary); font-size: 0.88rem; margin-bottom: 12px; }
.ack-check {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.88rem;
  color: var(--text-primary);
}
.ack-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  margin-top: 16px;
}
</style>
