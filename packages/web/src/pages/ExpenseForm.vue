<template>
  <div class="expense-form-page">
    <div class="page-header">
      <button class="btn-icon" @click="$router.back()">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="15 18 9 12 15 6"/>
        </svg>
      </button>
      <h2 class="page-header-title">{{ route.name === 'ExpenseEdit' ? '编辑报销' : '新建报销' }}</h2>
    </div>

    <div class="form-body">
      <div v-if="draftRestored" class="draft-notice" role="status">
        <span>已恢复上次未保存的草稿。</span>
        <button type="button" class="btn-secondary btn-sm" @click="discardDraft">放弃草稿</button>
      </div>

      <CaptureWorkbench
        v-if="captureV2"
        :features="aiStore.status?.features ?? null"
        @result="onCaptureResult"
      />

      <div v-if="!captureV2" class="card ai-card">
        <div class="ai-card-header" @click="showAI = !showAI">
          <div class="ai-label">
            <span class="ai-icon">🤖</span>
            <span class="font-heading">AI 智能填单</span>
            <AiStatusBadge />
          </div>
          <svg class="ai-arrow" :class="{ open: showAI }" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="6 9 12 15 18 9"/>
          </svg>
        </div>
        <div v-show="showAI" class="ai-card-body">
          <div class="ai-tabs">
            <button
              class="ai-tab"
              :class="{ active: aiTab === 'text', 'ai-tab-disabled': !aiFeatureOn('captureText') }"
              @click="selectAiTab('text')"
            >📝 文字识别</button>
            <button
              class="ai-tab"
              :class="{ active: aiTab === 'image', 'ai-tab-disabled': !aiFeatureOn('captureImage') }"
              @click="selectAiTab('image')"
            >📸 截图识别</button>
            <button
              class="ai-tab"
              :class="{ active: aiTab === 'invoice', 'ai-tab-disabled': !aiFeatureOn('captureInvoice') }"
              @click="selectAiTab('invoice')"
            >📄 上传发票</button>
          </div>

          <p class="ai-hint">{{ aiTabHints[aiTab] }}</p>

          <!-- 文字模式 -->
          <div v-show="aiTab === 'text'" class="ai-input-row ai-text-row">
            <textarea
              v-model="aiTextInput"
              placeholder="例如：打车去机场85元，酒店两晚600元"
              rows="3"
            ></textarea>
            <div class="ai-invoice-picker">
              <button
                type="button"
                class="btn-secondary btn-sm ai-invoice-picker-btn"
                aria-haspopup="menu"
                :aria-expanded="invoicePickerOpen"
                @click="invoicePickerOpen = !invoicePickerOpen"
              >
                📁 发票文件
              </button>
              <div v-if="invoicePickerOpen" class="ai-invoice-menu" role="menu">
                <button type="button" role="menuitem" @click="pickTextInvoiceFiles">选择发票文件…</button>
                <button type="button" role="menuitem" @click="pickTextInvoiceFolder">选择发票文件夹…</button>
              </div>
            </div>
            <input
              ref="textInvoiceFileInput"
              class="ai-text-invoice-input"
              type="file"
              accept=".pdf,.ofd"
              multiple
              style="display:none"
              @change="handleTextInvoiceSelect"
            />
            <input
              ref="textInvoiceDirInput"
              class="ai-text-invoice-dir"
              type="file"
              webkitdirectory
              style="display:none"
              @change="handleTextInvoiceSelect"
            />
          </div>
          <div v-show="aiTab === 'text'" class="ai-text-files">
            <div v-if="textInvoiceFiles.length" class="ai-file-chips">
              <span
                v-for="(file, index) in textInvoiceFiles"
                :key="invoiceFileKey(file)"
                class="ai-file-chip"
                :title="file.name"
              >
                {{ file.name }}
                <button
                  type="button"
                  class="ai-file-remove"
                  :aria-label="`移除 ${file.name}`"
                  @click="removeTextInvoiceFile(index)"
                >×</button>
              </span>
            </div>
            <div v-if="aiFileNotice" class="ai-file-notice" role="status">{{ aiFileNotice }}</div>
            <div
              v-if="aiLoading && aiFileProgress.total > 0"
              class="ai-file-progress"
              role="status"
              aria-live="polite"
            >
              发票识别中… {{ aiFileProgress.done }}/{{ aiFileProgress.total }}
            </div>
            <ul v-if="aiFileErrors.length" class="ai-file-errors" role="alert">
              <li v-for="(message, index) in aiFileErrors" :key="index">{{ message }}</li>
            </ul>
          </div>

          <!-- 截图模式 -->
          <div v-show="aiTab === 'image'" class="ai-image-area" @click="($refs.imageInput as HTMLInputElement).click()" @paste="handlePaste">
            <input
              ref="imageInput"
              type="file"
              accept="image/*"
              style="display:none"
              @change="handleImageSelect"
            />
            <div v-if="aiImagePreview" class="ai-image-preview-wrapper">
              <img :src="aiImagePreview" class="ai-image-preview" />
              <button class="btn-remove ai-image-clear" @click.stop="aiImagePreview=''; aiImageBase64=''">✕</button>
            </div>
            <div v-else class="ai-image-placeholder">
              <span class="ai-image-icon">🖼️</span>
              <span>点击选择图片，或直接 Ctrl+V 粘贴截图</span>
            </div>
          </div>

          <!-- 发票模式 -->
          <div v-show="aiTab === 'invoice'" class="ai-file-row">
            <label class="ai-file-label">
              <input
                type="file"
                accept=".pdf,.ofd"
                style="display:none"
                @change="handleInvoiceSelect"
              />
              <span class="ai-file-btn">📎 选择文件</span>
            </label>
            <span v-if="aiInvoiceFile" class="ai-file-name">{{ aiInvoiceFile.name }}</span>
            <span v-else class="ai-file-hint">支持 PDF / OFD 格式</span>
          </div>

          <button class="btn-ai" @click="handleAIParse" :disabled="aiLoading || !canAIParse">
            <template v-if="aiLoading">
              <span class="spinner"></span> AI 识别中...
            </template>
            <template v-else>
              ✨ AI 识别
            </template>
          </button>

          <div v-if="aiError" class="ai-inline-error" role="alert">{{ aiError }}</div>
          <div
            v-else-if="aiParsed && aiResult.length === 0 && aiFileErrors.length === 0 && !aiLoading"
            class="ai-inline-empty"
            role="status"
            aria-live="polite"
          >
            未识别到内容，请换一张更清晰的图片或改用手动填写
          </div>

          <div v-if="aiResult.length > 0" class="ai-result">
            <p class="ai-result-title">识别结果（可修改后确认）</p>
            <div v-for="(item, i) in aiResult" :key="i" class="ai-result-item">
              <select v-model="item.categoryName">
                <option v-for="c in categories" :key="c.id" :value="c.name">{{ c.name }}</option>
              </select>
              <input v-model.number="item.amount" type="number" min="0" step="0.01" />
              <input v-model="item.expenseDate" type="date" />
              <input v-model="item.description" type="text" placeholder="说明" />
              <button class="btn-remove" @click="aiResult.splice(i, 1)">✕</button>
            </div>
            <div class="ai-result-actions">
              <button class="btn-secondary btn-sm" @click="clearAIResult">清空</button>
              <button class="btn-primary btn-sm" @click="applyAIResult">✅ 填入表单</button>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <h3 class="form-section-title font-heading">基本信息</h3>
        <div class="form-grid">
          <div class="field full">
            <label>标题 <span class="required">*</span></label>
            <input v-model="form.title" data-test="expense-title" type="text" placeholder="例如：6月出差报销" />
          </div>
          <div class="field full">
            <label>说明</label>
            <textarea v-model="form.description" placeholder="报销原因、备注等..." rows="2"></textarea>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="section-title-row">
          <h3 class="form-section-title font-heading">费用明细</h3>
          <button class="btn-secondary btn-sm" @click="addItem">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
            </svg>
            添加
          </button>
        </div>

        <div class="items-table-wrap">
        <table class="items-table">
          <thead>
            <tr>
              <th>类别</th>
              <th>日期</th>
              <th>金额</th>
              <th>说明</th>
              <th style="width:50px;"></th>
            </tr>
          </thead>
          <tbody>
            <template v-for="(item, i) in form.items" :key="i">
              <tr>
                <td>
                  <select v-model="item.categoryId">
                    <option value="">选择类别</option>
                    <option v-for="c in categories" :key="c.id" :value="c.id">{{ c.name }}</option>
                  </select>
                </td>
                <td><input v-model="item.expenseDate" type="date" /></td>
                <td><input v-model.number="item.amount" type="number" min="0" step="0.01" placeholder="0.00" /></td>
                <td><input v-model="item.description" type="text" placeholder="用途说明" /></td>
                <td>
                  <button class="btn-remove" @click="removeItem(i)" :disabled="form.items.length <= 1">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                    </svg>
                  </button>
                </td>
              </tr>
              <tr class="invoice-row">
                <td colspan="5" v-if="item.uploadedInvoice">
                  &#x1f4ce; {{ item.uploadedInvoice.fileName }} &mdash;
                  <span class="table-link" @click="downloadInvoice(item.uploadedInvoice)">下载</span>
                </td>
                <td colspan="5" v-else-if="item.pendingInvoiceFile">
                  &#x1f4ce; {{ item.pendingInvoiceFile.name }} &mdash;
                  <span class="pending-hint">保存后自动上传</span>
                  <span class="table-link" @click="item.pendingInvoiceFile = undefined">移除</span>
                </td>
                <td colspan="5" v-else>
                  <input type="file" accept=".pdf,.ofd" @change="(e:any) => selectInvoiceForItem(i, e)" style="font-size:12px" />
                </td>
              </tr>
            </template>
          </tbody>
          <tfoot>
            <tr>
              <td colspan="2" class="text-right total-label">合计</td>
              <td class="text-right total-value">&yen;{{ totalAmount.toFixed(2) }}</td>
              <td colspan="2"></td>
            </tr>
          </tfoot>
        </table>
        </div>
      </div>

      <InvoiceVerificationPanel
        :summary="verification"
        :invoices="panelInvoices"
        :loading="verifying"
        :can-run="canVerify"
        @verify="runVerification"
      />

      <div v-if="verification || serverChecks.length" class="verification-bar" data-test="verification-bar">
        <VerificationBadge :risk="verificationRisk" :count="verificationBadgeCount" />
        <span v-if="verificationRisk === 'blocked'" class="verification-hint">
          存在阻断性差异，请修改后再提交
        </span>
        <span v-else-if="verificationRisk === 'warning'" class="verification-hint">
          {{ warningCount }} 项提醒，提交后审批人可见
        </span>
        <VerificationDiff v-if="diffChecks.length" :checks="diffChecks" data-test="verification-diff" />
      </div>

      <PolicyCheckList
        v-if="policyEnabled && policyResult"
        :status="policyResult.status"
        :checks="policyResult.checks"
        :policy-versions="policyResult.policyVersions"
        :degraded="policyResult.degraded"
      />

      <div v-if="error" class="error-msg">{{ error }}</div>

      <div class="form-footer">
        <button class="btn-secondary" @click="handleSave" :disabled="saving">保存草稿</button>
        <button
          class="btn-primary"
          data-test="submit-expense"
          @click="handleSubmit"
          :disabled="saving || verificationRisk === 'blocked' || policyResult?.status === 'blocked'"
          :title="verificationRisk === 'blocked' ? '存在阻断性差异，请先修改' : (policyResult?.status === 'blocked' ? '存在政策阻断项，请先修改' : '')"
        >{{ saving ? '提交中...' : '提交审批' }}</button>
      </div>
      <AiSetupGuide :open="aiGuideOpen" :status="aiStore.status" @close="aiGuideOpen = false" />
    </div>
    <CaptureReviewSheet
      :open="captureSheetOpen"
      :result="captureResult"
      :categories="categories"
      @apply="applyCaptureResult"
      @cancel="cancelCaptureResult"
    />
  </div>
</template>

<script setup lang="ts">
import { reactive, computed, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import api from '../api/index'
import InvoiceVerificationPanel from '../components/InvoiceVerificationPanel.vue'
import AiStatusBadge from '../components/AiStatusBadge.vue'
import AiSetupGuide from '../components/AiSetupGuide.vue'
import CaptureWorkbench from '../components/CaptureWorkbench.vue'
import CaptureReviewSheet from '../components/CaptureReviewSheet.vue'
import VerificationBadge from '../components/VerificationBadge.vue'
import VerificationDiff from '../components/VerificationDiff.vue'
import PolicyCheckList from '../components/PolicyCheckList.vue'
import type { CaptureResult } from '../types/ai-capture'
import { useAiStore } from '../stores/ai'
import { isAiFeatureEnabled, type AiFeature } from '../utils/ai-status'
import { apiErrorMessage, downloadFile } from '../utils/download'
import {
  clearDraftFields,
  clearDraftFiles,
  hasDraftContent,
  loadDraftFields,
  loadDraftFiles,
  saveDraftFields,
  saveDraftFiles,
  type DraftFields,
} from '../utils/expense-draft'
import { clearExpenseCopy, loadExpenseCopy } from '../utils/expense-copy'

const router = useRouter()
const route = useRoute()
const saving = ref(false)
const error = ref('')
const expenseId = ref<string | null>(null)
const verification = ref<any>(null)
const verifying = ref(false)
const serverChecks = ref<any[]>([])
const policyEnabled = import.meta.env.VITE_POLICY_PRECHECK === 'true'
const policyResult = ref<any>(null)
const draftRestored = ref(false)
let draftTimer: ReturnType<typeof setTimeout> | null = null
let verifyTimer: ReturnType<typeof setTimeout> | null = null
let draftReady = false

const showAI = ref(false)
const captureV2 = import.meta.env.VITE_AI_CAPTURE_V2 === 'true'
const captureResult = ref<CaptureResult | null>(null)
const captureSheetOpen = ref(false)
const aiTab = ref<'text' | 'image' | 'invoice'>('text')
const aiStore = useAiStore()
const aiGuideOpen = ref(false)
const AI_FEATURE_BY_TAB: Record<'text' | 'image' | 'invoice', AiFeature> = {
  text: 'captureText',
  image: 'captureImage',
  invoice: 'captureInvoice',
}
const aiTextInput = ref('')
const aiImagePreview = ref('')
const aiImageBase64 = ref('')
const aiInvoiceFile = ref<File | null>(null)
const aiLoading = ref(false)
const aiError = ref('')
const aiParsed = ref(false)
const aiResult = ref<Array<{
  categoryName: string
  amount: number
  expenseDate: string
  description: string
  sourceFile?: File
}>>([])
const textInvoiceFiles = ref<File[]>([])
const textInvoiceFileInput = ref<HTMLInputElement | null>(null)
const textInvoiceDirInput = ref<HTMLInputElement | null>(null)
const invoicePickerOpen = ref(false)
const aiFileProgress = ref<{ done: number; total: number }>({ done: 0, total: 0 })
const aiFileNotice = ref('')
const aiFileErrors = ref<string[]>([])

const AI_REQUEST_TIMEOUT = 120000
const MAX_TEXT_INVOICE_FILES = 20
const MAX_TEXT_INVOICE_FILE_BYTES = 20 * 1024 * 1024
const INVOICE_EXTENSIONS = ['.pdf', '.ofd']

const aiTabHints: Record<string, string> = {
  text: '输入文字描述，或点击右侧「发票文件」选择多个发票 / 整个文件夹，AI 自动解析费用明细',
  image: '上传报销截图或微信/支付宝付款截图，AI 识别费用信息',
  invoice: '上传 PDF / OFD 格式的电子发票，AI 提取发票内容',
}

const canAIParse = computed(() => {
  if (aiTab.value === 'text') {
    return aiTextInput.value.trim().length > 0 || textInvoiceFiles.value.length > 0
  }
  if (aiTab.value === 'image') return !!aiImageBase64.value
  if (aiTab.value === 'invoice') return !!aiInvoiceFile.value
  return false
})

function aiFeatureOn(feature: AiFeature): boolean {
  // Until the first status response arrives, keep entries usable; the parse
  // path still turns a 503 into a setup guide either way.
  if (!aiStore.status) return true
  return isAiFeatureEnabled(aiStore.status, feature)
}

function onCaptureResult(result: CaptureResult) {
  captureResult.value = result
  captureSheetOpen.value = true
}

function applyCaptureResult(payload: {
  title: string
  items: Array<{ categoryId: string; amount: number; expenseDate: string; description: string }>
}) {
  if (!form.title.trim() && payload.title.trim()) form.title = payload.title.trim()
  form.items = payload.items.map((item) => ({ ...item }))
  captureSheetOpen.value = false
  captureResult.value = null
}

function cancelCaptureResult() {
  captureSheetOpen.value = false
  captureResult.value = null
}

function openAiGuide() {
  aiGuideOpen.value = true
}

function selectAiTab(tab: 'text' | 'image' | 'invoice') {
  if (!aiFeatureOn(AI_FEATURE_BY_TAB[tab])) {
    openAiGuide()
    return
  }
  aiTab.value = tab
}

function noteAiFailure(cause: any) {
  if (cause?.response?.status === 503) {
    void aiStore.refresh(true)
    openAiGuide()
  }
}

interface Category { id: string; name: string }
const categories = ref<Category[]>([])

interface InvoiceInfo {
  id: string
  fileName: string
  invoiceNo?: string
  verificationStatus?: string
  verificationResult?: any
  _expenseId?: string
  _itemId?: string
}

interface FormItem {
  categoryId: string
  amount: number
  expenseDate: string
  description: string
  id?: string
  uploadedInvoice?: InvoiceInfo
  pendingInvoiceFile?: File
}

const form = reactive({
  title: '',
  description: '',
  items: [{ categoryId: '', amount: 0, expenseDate: new Date().toISOString().slice(0, 10), description: '' } as FormItem]
})

const totalAmount = computed(() =>
  form.items.reduce((sum, item) => sum + (item.amount || 0), 0)
)

const panelInvoices = computed(() =>
  form.items
    .filter((item) => item.uploadedInvoice)
    .map((item) => ({
      invoiceId: item.uploadedInvoice!.id,
      id: item.uploadedInvoice!.id,
      itemId: item.id,
      fileName: item.uploadedInvoice!.fileName,
      invoiceNo: item.uploadedInvoice!.invoiceNo,
      status: item.uploadedInvoice!.verificationStatus,
      verificationResult: item.uploadedInvoice!.verificationResult,
    }))
)

const canVerify = computed(() => !!expenseId.value && panelInvoices.value.length > 0)

const verificationRisk = computed<'blocked' | 'warning' | 'pass' | 'unverified' | undefined>(() => {
  const summary = verification.value
  if (!summary) return undefined
  if (summary.risk) return summary.risk
  switch (summary.status) {
    case 'warning': return 'warning'
    case 'unverified':
    case 'error': return 'unverified'
    case 'pass':
    case 'no_invoices': return 'pass'
    default: return undefined
  }
})

const diffChecks = computed<any[]>(() => {
  if (serverChecks.value.length) return serverChecks.value
  const summary = verification.value
  if (!summary) return []
  const all = [...(summary.checks || [])]
  for (const invoice of summary.invoices || []) {
    all.push(...(invoice.checks || []))
  }
  return all.filter((check: any) => check.ok === false && check.severity !== 'info')
})

const warningCount = computed(() =>
  diffChecks.value.filter((check: any) => check.severity !== 'error' && check.key !== 'duplicate').length
)
const blockedCount = computed(() =>
  diffChecks.value.filter((check: any) => check.severity === 'error' || check.key === 'duplicate').length
)
const verificationBadgeCount = computed(() =>
  verificationRisk.value === 'blocked' ? (blockedCount.value || 1) : warningCount.value
)

function handlePaste(e: ClipboardEvent) {
  if (aiTab.value !== 'image') return
  const items = e.clipboardData?.items
  if (items) {
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const blob = item.getAsFile()
        if (blob) {
          const reader = new FileReader()
          reader.onload = () => {
            aiImagePreview.value = reader.result as string
            aiImageBase64.value = reader.result as string
          }
          reader.readAsDataURL(blob)
        }
        break
      }
    }
  }
}

function handleImageSelect(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  processImageFile(file)
}

function processImageFile(file: File) {
  const reader = new FileReader()
  reader.onload = () => {
    aiImagePreview.value = reader.result as string
    aiImageBase64.value = reader.result as string
  }
  reader.readAsDataURL(file)
}

function handleInvoiceSelect(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  aiInvoiceFile.value = file
}

function isInvoiceFile(file: File): boolean {
  const name = file.name.toLowerCase()
  return INVOICE_EXTENSIONS.some(ext => name.endsWith(ext))
}

function invoiceFileKey(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`
}

function addTextInvoiceFiles(selected: File[]) {
  let ignored = 0
  const seen = new Set(textInvoiceFiles.value.map(invoiceFileKey))
  const next = [...textInvoiceFiles.value]
  for (const file of selected) {
    if (!isInvoiceFile(file) || file.size > MAX_TEXT_INVOICE_FILE_BYTES) {
      ignored++
      continue
    }
    const key = invoiceFileKey(file)
    if (seen.has(key)) {
      ignored++
      continue
    }
    if (next.length >= MAX_TEXT_INVOICE_FILES) {
      ignored++
      continue
    }
    seen.add(key)
    next.push(file)
  }
  textInvoiceFiles.value = next
  aiFileNotice.value = ignored > 0
    ? `已忽略 ${ignored} 个文件（仅支持 PDF/OFD、单个不超过 20MB、最多 ${MAX_TEXT_INVOICE_FILES} 个）`
    : ''
}

function handleTextInvoiceSelect(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files || [])
  if (files.length) addTextInvoiceFiles(files)
  input.value = ''
  invoicePickerOpen.value = false
}

function pickTextInvoiceFiles() {
  invoicePickerOpen.value = false
  if (!aiFeatureOn('captureInvoice')) {
    openAiGuide()
    return
  }
  textInvoiceFileInput.value?.click()
}

function pickTextInvoiceFolder() {
  invoicePickerOpen.value = false
  if (!aiFeatureOn('captureInvoice')) {
    openAiGuide()
    return
  }
  textInvoiceDirInput.value?.click()
}

function removeTextInvoiceFile(index: number) {
  textInvoiceFiles.value.splice(index, 1)
  aiFileNotice.value = ''
}

function aiErrorMessage(error: any, fallback: string): string {
  if (error?.code === 'ECONNABORTED') return '识别超时，AI 模型响应较慢，请稍后重试'
  return error?.response?.data?.error?.message || error?.message || fallback
}

async function handleAIParse() {
  aiLoading.value = true
  aiError.value = ''
  aiParsed.value = false
  aiFileErrors.value = []
  aiFileProgress.value = { done: 0, total: 0 }
  try {
    if (aiTab.value === 'text') {
      const items: typeof aiResult.value = []
      const errors: string[] = []
      const text = aiTextInput.value.trim()
      if (text) {
        try {
          const res = await api.post(
            '/ai/parse',
            { text },
            { timeout: AI_REQUEST_TIMEOUT },
          )
          items.push(...(res.data.items || []))
        } catch (e: any) {
          noteAiFailure(e)
          errors.push(`文字识别：${aiErrorMessage(e, '识别失败')}`)
        }
      }
      const files = textInvoiceFiles.value
      aiFileProgress.value = { done: 0, total: files.length }
      for (let index = 0; index < files.length; index++) {
        const file = files[index]
        const formData = new FormData()
        formData.append('file', file)
        try {
          const res = await api.post('/ai/parse-invoice', formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
            timeout: AI_REQUEST_TIMEOUT,
          })
          items.push(...(res.data.items || []).map((item: any) => ({ ...item, sourceFile: file })))
        } catch (e: any) {
          noteAiFailure(e)
          errors.push(`${file.name}：${aiErrorMessage(e, '识别失败')}`)
        } finally {
          aiFileProgress.value = { done: index + 1, total: files.length }
        }
      }
      aiResult.value = items
      aiFileErrors.value = errors
    } else if (aiTab.value === 'image') {
      const res = await api.post(
        '/ai/parse',
        { image: aiImageBase64.value },
        { timeout: AI_REQUEST_TIMEOUT },
      )
      aiResult.value = res.data.items || []
    } else if (aiTab.value === 'invoice') {
      const formData = new FormData()
      formData.append('file', aiInvoiceFile.value!)
      const res = await api.post('/ai/parse-invoice', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: AI_REQUEST_TIMEOUT,
      })
      const invoiceFile = aiInvoiceFile.value
      aiResult.value = (res.data.items || []).map((item: any) => ({
        ...item,
        sourceFile: invoiceFile || undefined,
      }))
    }
    aiParsed.value = true
  } catch (e: any) {
    noteAiFailure(e)
    aiError.value = aiErrorMessage(e, 'AI 识别失败，请重试')
  } finally {
    aiLoading.value = false
  }
}

watch(aiTab, () => {
  aiError.value = ''
  aiParsed.value = false
  aiResult.value = []
  aiFileErrors.value = []
  aiFileProgress.value = { done: 0, total: 0 }
})

function clearAIResult() {
  aiTextInput.value = ''
  aiImagePreview.value = ''
  aiImageBase64.value = ''
  aiInvoiceFile.value = null
  aiResult.value = []
  aiError.value = ''
  aiParsed.value = false
  textInvoiceFiles.value = []
  aiFileNotice.value = ''
  aiFileErrors.value = []
  aiFileProgress.value = { done: 0, total: 0 }
  invoicePickerOpen.value = false
}

function isBlankItem(item: FormItem): boolean {
  return !item.id
    && !item.amount
    && !(item.description || '').trim()
    && !item.categoryId
}

function applyAIResult() {
  const recognized = aiResult.value.map(item => {
    const cat = categories.value.find(c => c.name === item.categoryName)
    return {
      categoryId: cat?.id || 'c0000000-0000-0000-0000-000000000008',
      amount: item.amount,
      expenseDate: item.expenseDate,
      description: item.description,
      ...(item.sourceFile ? { pendingInvoiceFile: item.sourceFile } : {}),
    }
  })
  const existing = form.items.filter(item => !isBlankItem(item))
  form.items = [...existing, ...recognized]
  clearAIResult()
  showAI.value = false
}

const DRAFT_SAVE_DELAY_MS = 400

function currentDraftFields(): DraftFields {
  return {
    version: 1,
    title: form.title,
    description: form.description,
    aiTab: aiTab.value,
    items: form.items.map(item => ({
      categoryId: item.categoryId,
      amount: item.amount,
      expenseDate: item.expenseDate,
      description: item.description || '',
    })),
    updatedAt: Date.now(),
  }
}

function isDraftEnabled(): boolean {
  return !route.params.id && !expenseId.value
}

function scheduleDraftSave() {
  if (!draftReady || !isDraftEnabled()) return
  if (draftTimer) clearTimeout(draftTimer)
  draftTimer = setTimeout(() => { void persistDraft() }, DRAFT_SAVE_DELAY_MS)
}

async function persistDraft() {
  if (!isDraftEnabled()) return
  draftTimer = null
  const fields = currentDraftFields()
  if (!hasDraftContent(fields)) {
    clearDraftFields()
    await clearDraftFiles()
    return
  }
  saveDraftFields(fields)
  await saveDraftFiles(form.items.map(item => item.pendingInvoiceFile || null))
}

function clearDraftAfterSave() {
  if (draftTimer) {
    clearTimeout(draftTimer)
    draftTimer = null
  }
  draftRestored.value = false
  clearDraftFields()
  void clearDraftFiles()
}

function discardDraft() {
  if (!isDraftEnabled()) return
  draftRestored.value = false
  clearDraftFields()
  void clearDraftFiles()
  form.title = ''
  form.description = ''
  form.items = [{ categoryId: '', amount: 0, expenseDate: new Date().toISOString().slice(0, 10), description: '' }]
  aiTab.value = 'text'
  clearAIResult()
}

function handleBeforeUnload(event: BeforeUnloadEvent) {
  if (!isDraftEnabled()) return
  if (!hasDraftContent(currentDraftFields())) return
  event.preventDefault()
  event.returnValue = ''
}

function scheduleItemVerification() {
  if (!draftReady || saving.value) return
  if (!expenseId.value || panelInvoices.value.length === 0) return
  if (verifyTimer) clearTimeout(verifyTimer)
  verifyTimer = setTimeout(() => { void runVerification(false, 'items_updated') }, 1000)
}

watch(form, scheduleDraftSave, { deep: true })
watch(form, scheduleItemVerification, { deep: true })
watch(aiTab, scheduleDraftSave)

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', handleBeforeUnload)
  if (draftTimer) {
    clearTimeout(draftTimer)
    draftTimer = null
  }
  if (verifyTimer) {
    clearTimeout(verifyTimer)
    verifyTimer = null
  }
})

onMounted(async () => {
  window.addEventListener('beforeunload', handleBeforeUnload)
  try {
    const res = await api.get('/categories')
    categories.value = res.data || []
  } catch { /* use defaults below */ }
  if (categories.value.length === 0) {
    categories.value = [
      { id: 'c0000000-0000-0000-0000-000000000001', name: '交通' },
      { id: 'c0000000-0000-0000-0000-000000000002', name: '住宿' },
      { id: 'c0000000-0000-0000-0000-000000000003', name: '餐饮' },
      { id: 'c0000000-0000-0000-0000-000000000004', name: '招待' },
      { id: 'c0000000-0000-0000-0000-000000000005', name: '办公用品' },
      { id: 'c0000000-0000-0000-0000-000000000006', name: '通讯' },
      { id: 'c0000000-0000-0000-0000-000000000007', name: '培训' },
      { id: 'c0000000-0000-0000-0000-000000000008', name: '其他' },
    ]
  }

  if (isDraftEnabled()) {
    const draft = loadDraftFields()
    if (draft && hasDraftContent(draft)) {
      form.title = draft.title
      form.description = draft.description
      if (draft.aiTab === 'text' || draft.aiTab === 'image' || draft.aiTab === 'invoice') {
        aiTab.value = draft.aiTab
      }
      form.items = draft.items.length > 0
        ? draft.items.map(item => ({
            categoryId: item.categoryId,
            amount: item.amount,
            expenseDate: item.expenseDate,
            description: item.description,
          }))
        : [{ categoryId: '', amount: 0, expenseDate: new Date().toISOString().slice(0, 10), description: '' }]
      draftRestored.value = true
      const files = await loadDraftFiles()
      files.forEach((file, index) => {
        if (file && form.items[index]) form.items[index].pendingInvoiceFile = file
      })
    }
  }
  draftReady = true

  if (isDraftEnabled()) {
    if (!draftRestored.value) {
      const copy = loadExpenseCopy()
      if (copy && copy.items.length > 0) {
        if (copy.title) form.title = copy.title
        form.items = copy.items.map((item) => ({
          categoryId: item.categoryId,
          amount: item.amount,
          expenseDate: item.expenseDate,
          description: item.description || '',
        }))
      }
    }
    clearExpenseCopy()
  }

  if (route.params.id) {
    try {
      const res = await api.get(`/expenses/${route.params.id}`)
      const data = res.data
      const report = data.report || data
      const invoices = data.invoices || []
      form.title = report.title || ''
      form.description = report.description || ''
      form.items = (data.items || []).map((item: any) => {
        const invoice = invoices.find((inv: any) => inv.itemId === item.id)
        return {
          id: item.id,
          categoryId: item.categoryId,
          amount: item.amount,
          expenseDate: typeof item.expenseDate === 'string' ? item.expenseDate.slice(0, 10) : item.expenseDate,
          description: item.description || '',
          uploadedInvoice: invoice
            ? {
                id: invoice.id,
                fileName: invoice.fileName,
                invoiceNo: invoice.invoiceNo,
                verificationStatus: invoice.verificationStatus,
                verificationResult: invoice.verificationResult,
                _expenseId: route.params.id as string,
                _itemId: item.id,
              }
            : undefined,
        }
      })
      if (form.items.length === 0) {
        form.items = [{ categoryId: '', amount: 0, expenseDate: new Date().toISOString().slice(0, 10), description: '' }]
      }
      expenseId.value = route.params.id as string
      verification.value = data.verificationSummary || null
  } catch (e: any) {
    if (e?.response?.status === 404) {
      error.value = '报销单不存在或已被删除'
    } else {
      error.value = e?.response?.data?.error?.message || '加载报销数据失败'
    }
  }
  }
})

function addItem() {
  form.items.push({ categoryId: '', amount: 0, expenseDate: new Date().toISOString().slice(0, 10), description: '' })
}
function removeItem(index: number) { if (form.items.length > 1) form.items.splice(index, 1) }

function selectInvoiceForItem(index: number, event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const item = form.items[index]
  input.value = ''

  if (expenseId.value && item.id) {
    uploadInvoiceFile(item, file)
  } else {
    item.pendingInvoiceFile = file
  }
}

function resetLocalVerification() {
  verification.value = null
  for (const item of form.items) {
    if (item.uploadedInvoice) {
      item.uploadedInvoice.verificationStatus = 'pending'
      item.uploadedInvoice.verificationResult = undefined
    }
  }
}

async function uploadInvoiceFile(item: FormItem, file: File): Promise<boolean> {
  if (!expenseId.value || !item.id) {
    item.pendingInvoiceFile = file
    return false
  }

  error.value = ''
  const formData = new FormData()
  formData.append('file', file)
  try {
    const res = await api.post(`/expenses/${expenseId.value}/items/${item.id}/invoice`, formData)
    item.uploadedInvoice = { ...res.data, _expenseId: expenseId.value, _itemId: item.id }
    item.pendingInvoiceFile = undefined
    resetLocalVerification()
    if (!saving.value) void runVerification(false, 'invoice_uploaded')
    return true
  } catch (e: any) {
    item.pendingInvoiceFile = file
    error.value = e?.response?.data?.error?.message || '附件上传失败，请重试'
    return false
  }
}

async function uploadPendingInvoices(): Promise<boolean> {
  let allUploaded = true
  for (const item of form.items) {
    if (item.pendingInvoiceFile && item.id) {
      const ok = await uploadInvoiceFile(item, item.pendingInvoiceFile)
      if (!ok) allUploaded = false
    }
  }
  return allUploaded
}

function syncItemIds(returnedItems: any[]) {
  const used = new Set<string>()
  form.items = form.items.map(item => {
    if (item.id) return item
    const match = returnedItems.find((ci: any) =>
      !used.has(ci.id) &&
      ci.categoryId === item.categoryId &&
      Number(ci.amount) === Number(item.amount) &&
      ci.expenseDate === item.expenseDate &&
      (ci.description || '') === (item.description || '')
    )
    if (!match) return item
    used.add(match.id)
    return { ...item, id: match.id }
  })
}

async function reloadItemIds(reportId: string) {
  const res = await api.get(`/expenses/${reportId}`)
  syncItemIds(res.data.items || [])
}

async function runVerification(force = false, cause?: 'invoice_uploaded' | 'items_updated') {
  if (!expenseId.value) {
    error.value = '请先保存草稿后再进行 AI 核对'
    return
  }
  verifying.value = true
  error.value = ''
  try {
    const res = await api.post(
      `/expenses/${expenseId.value}/verify`,
      { force, ...(cause ? { cause } : {}) },
      { timeout: 180000 },
    )
    verification.value = res.data
    serverChecks.value = []
  } catch (e: any) {
    error.value = e?.response?.data?.error?.message || e?.message || 'AI 核对失败'
  } finally {
    verifying.value = false
  }
}

async function runPolicy() {
  if (!policyEnabled || !expenseId.value) return
  try {
    const res = await api.post(`/expenses/${expenseId.value}/policy-check`)
    policyResult.value = res.data
  } catch {
    policyResult.value = { status: 'pass', checks: [], policyVersions: [], degraded: true }
  }
}

async function downloadInvoice(invoice: InvoiceInfo) {
  try {
    await downloadFile(
      `/expenses/${invoice._expenseId}/items/${invoice._itemId}/invoice/${invoice.id}/download`,
      invoice.fileName || 'invoice',
    )
  } catch (e: any) {
    error.value = await apiErrorMessage(e, '下载失败')
  }
}

async function handleSave() {
  error.value = ''
  if (!form.title.trim()) { error.value = '请输入标题'; return }

  const validItems = form.items.filter(i => i.categoryId && i.amount > 0)
  if (validItems.length === 0) { error.value = '请至少填写一条费用明细'; return }

  saving.value = true
  try {
    if (expenseId.value) {
      await api.put(`/expenses/${expenseId.value}`, {
        title: form.title.trim(),
        description: form.description.trim(),
        items: validItems.map(i => ({
          id: i.id,
          categoryId: i.categoryId,
          amount: i.amount,
          expenseDate: i.expenseDate,
          description: i.description || ''
        }))
      })
      if (form.items.some(i => i.pendingInvoiceFile && !i.id)) {
        await reloadItemIds(expenseId.value)
      }
    } else {
      const res = await api.post('/expenses', {
        title: form.title.trim(),
        description: form.description.trim(),
        items: validItems.map(i => ({
          categoryId: i.categoryId,
          amount: i.amount,
          expenseDate: i.expenseDate,
          description: i.description || ''
        }))
      })
      expenseId.value = res.data.id
      syncItemIds(res.data.items || [])
    }
    resetLocalVerification()
    await uploadPendingInvoices()
    if (expenseId.value && panelInvoices.value.length > 0) {
      void runVerification(false)
    }
    void runPolicy()
    clearDraftAfterSave()
  } catch (e: any) {
    error.value = e?.response?.data?.error?.message || e?.message || '保存失败'
  } finally {
    saving.value = false
  }
}

async function handleSubmit() {
  error.value = ''
  serverChecks.value = []
  if (!form.title.trim()) { error.value = '请输入标题'; return }

  const validItems = form.items.filter(i => i.categoryId && i.amount > 0)
  if (validItems.length === 0) { error.value = '请至少填写一条费用明细'; return }

  saving.value = true
  try {
    let reportId = expenseId.value
    if (reportId) {
      await api.put(`/expenses/${reportId}`, {
        title: form.title.trim(),
        description: form.description.trim(),
        items: validItems.map(i => ({
          id: i.id,
          categoryId: i.categoryId,
          amount: i.amount,
          expenseDate: i.expenseDate,
          description: i.description || ''
        }))
      })
      if (form.items.some(i => i.pendingInvoiceFile && !i.id)) {
        await reloadItemIds(reportId)
      }
    } else {
      const res = await api.post('/expenses', {
        title: form.title.trim(),
        description: form.description.trim(),
        items: validItems.map(i => ({
          categoryId: i.categoryId,
          amount: i.amount,
          expenseDate: i.expenseDate,
          description: i.description || ''
        }))
      })
      reportId = res.data.id || res.data.report?.id
      if (reportId) {
        expenseId.value = reportId
        syncItemIds(res.data.items || [])
      }
    }
    resetLocalVerification()
    if (reportId) {
      const uploaded = await uploadPendingInvoices()
      if (!uploaded) return
      await api.post(`/expenses/${reportId}/submit`)
    }
    clearDraftAfterSave()
    router.push('/expenses')
  } catch (e: any) {
    const err = e?.response?.data?.error
    if (e?.response?.status === 409 && err?.code === 'VERIFICATION_BLOCKED') {
      const details = err.details || {}
      serverChecks.value = details.checks || []
      if (details.verificationSummary) verification.value = details.verificationSummary
      error.value = err.message || '存在阻断性差异，请先处理'
      return
    }
    if (e?.response?.status === 409 && err?.code === 'POLICY_BLOCKED') {
      const details = err.details || {}
      policyResult.value = {
        status: 'blocked',
        checks: details.checks || [],
        policyVersions: details.policyVersions || [],
      }
      error.value = err.message || '存在政策阻断项，请先处理'
      return
    }
    error.value = err?.message || e?.message || '提交失败'
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.form-body { max-width: 800px; display: flex; flex-direction: column; gap: 20px; }

.draft-notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border: 1px solid var(--accent-orange);
  background: var(--accent-orange-bg);
  border-radius: var(--radius-sm);
  font-size: 0.85rem;
  color: var(--text-secondary);
}

.form-section-title {
  font-size: 1.05rem;
  color: var(--text-primary);
  letter-spacing: 0.03em;
  margin-bottom: 18px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-light);
}

.section-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 4px;
}
.section-title-row .form-section-title { margin-bottom: 0; padding-bottom: 16px; flex: 1; }

.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
.field.full { grid-column: 1 / -1; }
.required { color: var(--accent-coral); }

.items-table { width: 100%; border-collapse: collapse; }
.items-table th {
  padding: 10px 8px;
  font-size: 0.75rem;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  text-align: left;
  border-bottom: 1px solid var(--border);
}
.items-table td { padding: 8px; border-bottom: 1px solid var(--border-light); }
.items-table tbody tr:last-child td { border-bottom: none; }
.items-table tfoot tr td { border-top: 2px solid var(--border); padding-top: 14px; font-size: 0.9rem; }
.total-label { font-weight: 600; color: var(--text-primary); }
.total-value { font-weight: 700; color: var(--accent-coral); font-size: 1.1rem; }

.items-table select {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg-input);
  color: var(--text-primary);
  font-family: var(--font-body);
  font-size: 13px;
}
.items-table input {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg-input);
  color: var(--text-primary);
  font-family: var(--font-body);
  font-size: 13px;
}

.btn-remove {
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--text-muted);
  border-radius: var(--radius-sm);
  transition: all var(--transition);
}
.btn-remove:hover { color: var(--accent-coral); background: var(--accent-coral-bg); }
.btn-remove:disabled { opacity: 0.3; cursor: not-allowed; }

.form-footer { display: flex; gap: 12px; justify-content: flex-end; padding-top: 8px; }

.error-msg {
  color: var(--accent-coral);
  background: var(--accent-coral-bg);
  padding: 10px 16px;
  border-radius: var(--radius-sm);
  font-size: 0.875rem;
}

.verification-bar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 16px;
  border: 1px solid var(--border-light);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
}
.verification-hint { font-size: 0.82rem; color: var(--text-secondary); }

/* AI Card */
.ai-card { border: 1px dashed var(--accent-orange); background: var(--accent-orange-bg); }
.ai-card-header { display: flex; align-items: center; justify-content: space-between; cursor: pointer; padding: 4px 0; }
.ai-label { display: flex; align-items: center; gap: 8px; }
.ai-icon { font-size: 1.3rem; }
.ai-badge { font-size: 0.7rem; background: var(--accent-orange); color: #fff; padding: 2px 8px; border-radius: 10px; }
.ai-arrow { transition: transform 0.2s; color: var(--text-secondary); }
.ai-arrow.open { transform: rotate(180deg); }
.ai-card-body { margin-top: 12px; }
.ai-hint { font-size: 0.825rem; color: var(--text-secondary); margin-bottom: 10px; }

.ai-tabs {
  display: flex;
  gap: 0;
  margin-bottom: 14px;
  border: 1px solid var(--accent-orange);
  border-radius: var(--radius-sm);
  overflow: hidden;
}
.ai-tab {
  flex: 1;
  padding: 8px 12px;
  font-size: 0.82rem;
  font-family: var(--font-body);
  background: transparent;
  color: var(--text-secondary);
  border: none;
  cursor: pointer;
  transition: all 0.2s;
  text-align: center;
}
.ai-tab + .ai-tab { border-left: 1px solid var(--accent-orange); }
.ai-tab.active {
  background: var(--accent-orange);
  color: #fff;
  font-weight: 600;
}
.ai-tab:hover:not(.active) { background: var(--accent-orange-bg); }
.ai-tab-disabled {
  opacity: 0.55;
  text-decoration: line-through;
}
.ai-tab-disabled::after {
  content: ' 未启用';
  font-size: 0.68rem;
  text-decoration: none;
  opacity: 0.9;
}

.ai-input-row textarea {
  width: 100%;
  padding: 12px;
  border: 1px solid var(--accent-orange);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  color: var(--text-primary);
  font-family: var(--font-body);
  font-size: 0.9rem;
  resize: vertical;
}

.ai-text-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.ai-text-row textarea {
  flex: 1 1 auto;
  min-width: 0;
  width: auto;
}
.ai-invoice-picker { position: relative; flex: 0 0 auto; }
.ai-invoice-picker-btn { white-space: nowrap; }
.ai-invoice-menu {
  position: absolute;
  right: 0;
  top: calc(100% + 4px);
  z-index: 20;
  min-width: 176px;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.ai-invoice-menu button {
  text-align: left;
  padding: 9px 12px;
  background: none;
  border: none;
  color: var(--text-primary);
  font-size: 0.85rem;
  cursor: pointer;
}
.ai-invoice-menu button:hover { background: var(--accent-orange-bg); }
.ai-text-files {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ai-file-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.ai-file-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 260px;
  padding: 3px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--bg-card);
  font-size: 0.78rem;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-file-remove {
  background: none;
  border: none;
  color: var(--accent-coral);
  cursor: pointer;
  font-size: 0.9rem;
  line-height: 1;
  padding: 0;
}
.ai-file-notice { font-size: 0.78rem; color: var(--text-muted); }
.ai-file-progress { font-size: 0.78rem; color: var(--accent-orange); }
.ai-file-errors {
  margin: 0;
  padding-left: 18px;
  font-size: 0.78rem;
  color: #b42318;
}

.ai-image-area {
  border: 2px dashed var(--accent-orange);
  border-radius: var(--radius-sm);
  padding: 20px;
  text-align: center;
  cursor: pointer;
  transition: background 0.2s;
  min-height: 100px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.ai-image-area:hover { background: var(--accent-orange-bg); }
.ai-image-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  color: var(--text-muted);
  font-size: 0.85rem;
}
.ai-image-icon { font-size: 2rem; }
.ai-image-preview-wrapper {
  position: relative;
  max-width: 100%;
}
.ai-image-preview {
  max-width: 100%;
  max-height: 200px;
  border-radius: var(--radius-sm);
  object-fit: contain;
}
.ai-image-clear {
  position: absolute;
  top: -8px;
  right: -8px;
  width: 24px;
  height: 24px;
  background: var(--accent-coral);
  color: #fff;
  border-radius: 50%;
  font-size: 12px;
}

.ai-file-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.ai-file-label { cursor: pointer; }
.ai-file-btn {
  display: inline-block;
  padding: 8px 16px;
  border: 1px solid var(--accent-orange);
  border-radius: var(--radius-sm);
  color: var(--accent-orange);
  font-size: 0.85rem;
  cursor: pointer;
  transition: all 0.2s;
}
.ai-file-btn:hover { background: var(--accent-orange-bg); }
.ai-file-name {
  font-size: 0.85rem;
  color: var(--text-primary);
  font-weight: 500;
  max-width: 300px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-file-hint {
  font-size: 0.8rem;
  color: var(--text-muted);
}
.btn-ai {
  margin-top: 10px;
  padding: 10px 24px;
  background: linear-gradient(135deg, var(--accent-orange), var(--accent-coral));
  color: #fff;
  border: none;
  border-radius: var(--radius-full);
  font-family: var(--font-body);
  font-size: 0.9rem;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: opacity 0.2s;
}
.btn-ai:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-ai:hover:not(:disabled) { opacity: 0.9; }

.spinner {
  width: 14px; height: 14px;
  border: 2px solid rgba(255,255,255,0.3);
  border-top-color: #fff;
  border-radius: 50%;
  animation: spin 0.6s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }

.ai-inline-error {
  margin-top: 12px;
  padding: 8px 10px;
  border-radius: 6px;
  font-size: 0.82rem;
  color: #b42318;
  background: #fef3f2;
  border: 1px solid #fecdca;
}
.ai-inline-empty {
  margin-top: 12px;
  padding: 8px 10px;
  border-radius: 6px;
  font-size: 0.82rem;
  color: var(--text-muted);
  background: var(--bg-subtle, #f8f9fa);
  border: 1px solid var(--border);
}

.ai-result { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--border); }
.ai-result-title { font-size: 0.8rem; color: var(--text-muted); margin-bottom: 10px; }
.ai-result-item {
  display: flex;
  gap: 6px;
  margin-bottom: 6px;
  align-items: center;
}
.ai-result-item select,
.ai-result-item input {
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  color: var(--text-primary);
  font-family: var(--font-body);
  font-size: 0.82rem;
  flex: 1;
}
.ai-result-item input[type="number"] { flex: 0 0 90px; }
.ai-result-item input[type="date"] { flex: 0 0 130px; }
.ai-result-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 10px; }


.invoice-row td {
  padding-top: 0;
  padding-bottom: 12px;
  border-bottom-width: 2px;
  font-size: 0.8rem;
  color: var(--text-secondary);
}

.table-link {
  color: var(--accent-coral);
  cursor: pointer;
  text-decoration: underline;
  transition: opacity 0.15s;
}
.table-link:hover { opacity: 0.75; }
.pending-hint { color: var(--text-muted); font-size: 0.78rem; margin-left: 4px; }

@media (max-width: 768px) {
  .form-body { gap: 16px; }
  .form-grid { grid-template-columns: 1fr; }
  .form-body .card { padding: 16px; }
  .page-header .btn-icon { width: 44px; height: 44px; }

  .items-table-wrap {
    margin: 0 -4px;
    padding: 0 4px;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
  }
  .items-table { min-width: 600px; }
  .items-table input,
  .items-table select,
  .ai-input-row textarea,
  .ai-result-item select,
  .ai-result-item input {
    font-size: 16px;
  }

  .ai-text-row { flex-direction: column; }
  .ai-invoice-picker,
  .ai-invoice-picker-btn { width: 100%; }
  .ai-invoice-menu {
    left: 0;
    right: auto;
    width: 100%;
    min-width: 0;
  }
  .ai-result-item { flex-wrap: wrap; }
  .ai-result-item input[type="number"],
  .ai-result-item input[type="date"] { flex: 1 1 120px; }

  .draft-notice { flex-direction: column; align-items: stretch; }
  .form-footer { flex-direction: column-reverse; }
  .form-footer .btn-primary,
  .form-footer .btn-secondary { width: 100%; }
}
</style>
