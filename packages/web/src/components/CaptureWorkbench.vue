<template>
  <div class="capture-workbench">
    <div class="capture-head">
      <h3 class="font-heading">怎么记这一笔？</h3>
      <AiStatusBadge />
    </div>

    <div class="capture-modes">
      <button
        v-for="entry in entries"
        :key="entry.mode"
        type="button"
        class="capture-mode"
        :class="{ active: mode === entry.mode, disabled: !featureOn(entry.feature) }"
        :data-test="`capture-mode-${entry.mode}`"
        @click="selectMode(entry)"
      >
        <span class="capture-mode-icon">{{ entry.icon }}</span>
        <span>{{ entry.label }}</span>
      </button>
    </div>

    <div v-if="mode === 'text'" class="capture-input">
      <textarea
        v-model="text"
        rows="3"
        placeholder="例：昨天打车 85，酒店两晚 600"
      ></textarea>
    </div>

    <div v-else-if="mode === 'image'" class="capture-input">
      <label class="capture-file">
        <input type="file" accept="image/*" style="display:none" @change="onImage" />
        <span>{{ imageFile ? imageFile.name : '选择图片或截图' }}</span>
      </label>
    </div>

    <div v-else class="capture-input">
      <label class="capture-file">
        <input
          type="file"
          accept=".pdf,.ofd"
          multiple
          style="display:none"
          @change="onInvoices"
        />
        <span>{{ invoiceLabel }}</span>
      </label>
      <p class="capture-hint">一次最多 20 张，单张 ≤ 20MB</p>
    </div>

    <div class="capture-footer">
      <span class="capture-hint">识别结果会先进入确认单，不会直接改表单。</span>
      <button
        type="button"
        class="btn-ai"
        data-test="capture-submit"
        :disabled="loading || !canSubmit"
        @click="submit"
      >
        {{ loading ? '识别中…' : 'AI 识别' }}
      </button>
    </div>

    <div v-if="error" class="capture-error" role="alert">{{ error }}</div>

    <AiSetupGuide :open="guideOpen" :status="aiStore.status" @close="guideOpen = false" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import AiStatusBadge from './AiStatusBadge.vue'
import AiSetupGuide from './AiSetupGuide.vue'
import { useAiStore } from '../stores/ai'
import { isAiFeatureEnabled, type AiFeature, type AiStatus } from '../utils/ai-status'
import { captureImage, captureInvoices, captureText } from '../api/ai-capture'
import type { CaptureMode, CaptureResult } from '../types/ai-capture'

const props = defineProps<{ features?: AiStatus['features'] | null }>()
const emit = defineEmits<{ result: [CaptureResult] }>()

const aiStore = useAiStore()
const mode = ref<CaptureMode>('text')
const text = ref('')
const imageFile = ref<File | null>(null)
const invoiceFiles = ref<File[]>([])
const loading = ref(false)
const error = ref('')
const guideOpen = ref(false)

const entries: Array<{ mode: CaptureMode; label: string; icon: string; feature: AiFeature }> = [
  { mode: 'text', label: '说一句', icon: '💬', feature: 'captureText' },
  { mode: 'image', label: '贴张图', icon: '📷', feature: 'captureImage' },
  { mode: 'invoice', label: '传发票', icon: '🧾', feature: 'captureInvoice' },
]

const activeFeatures = computed<AiStatus['features'] | null>(() => {
  if (props.features !== undefined) return props.features
  return aiStore.status?.features ?? null
})

function featureOn(feature: AiFeature): boolean {
  if (!activeFeatures.value) return true
  return isAiFeatureEnabled({ features: activeFeatures.value } as AiStatus, feature)
}

function selectMode(entry: (typeof entries)[number]) {
  if (!featureOn(entry.feature)) {
    guideOpen.value = true
    return
  }
  mode.value = entry.mode
  error.value = ''
}

const invoiceLabel = computed(() =>
  invoiceFiles.value.length > 0
    ? `已选择 ${invoiceFiles.value.length} 张发票`
    : '选择 PDF / OFD 发票（可多选）',
)

function onImage(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  imageFile.value = file ?? null
}

function onInvoices(event: Event) {
  invoiceFiles.value = Array.from((event.target as HTMLInputElement).files ?? [])
}

const canSubmit = computed(() => {
  if (mode.value === 'text') return text.value.trim().length > 0
  if (mode.value === 'image') return !!imageFile.value
  return invoiceFiles.value.length > 0
})

function failureMessage(cause: any): string {
  const message = cause?.response?.data?.error?.message
  return typeof message === 'string' && message.trim() ? message : 'AI 识别失败，请重试或手填'
}

async function submit() {
  if (!canSubmit.value || loading.value) return
  const current = entries.find((entry) => entry.mode === mode.value)
  if (current && !featureOn(current.feature)) {
    guideOpen.value = true
    return
  }
  error.value = ''
  loading.value = true
  try {
    const result =
      mode.value === 'text'
        ? await captureText(text.value.trim())
        : mode.value === 'image'
          ? await captureImage(imageFile.value as File)
          : await captureInvoices(invoiceFiles.value)
    emit('result', result)
    if (mode.value !== 'text') {
      imageFile.value = null
      invoiceFiles.value = []
    }
  } catch (cause: any) {
    error.value = failureMessage(cause)
    if (cause?.response?.status === 503) {
      void aiStore.refresh(true)
      guideOpen.value = true
    }
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.capture-workbench {
  background: #fffdf9;
  border: 1px solid #f0e6da;
  border-radius: 14px;
  padding: 1rem 1.1rem 1.1rem;
  box-shadow: var(--shadow-sm, 0 2px 8px rgba(60, 40, 20, 0.06));
}
.capture-head { display: flex; align-items: center; justify-content: space-between; gap: 0.6rem; }
.capture-head h3 { margin: 0; font-size: 1rem; }
.capture-modes { display: flex; gap: 0.5rem; margin: 0.8rem 0; flex-wrap: wrap; }
.capture-mode {
  display: inline-flex; align-items: center; gap: 0.35rem;
  padding: 0.45rem 0.85rem;
  border: 1px solid #eadfd2;
  border-radius: 999px;
  background: #fff;
  cursor: pointer;
  font-size: 0.85rem;
}
.capture-mode.active { border-color: #b8875a; background: #f8efe4; }
.capture-mode.disabled { opacity: 0.5; }
.capture-mode-icon { font-size: 1rem; }
.capture-input textarea {
  width: 100%; resize: vertical; font-size: 0.88rem;
  border-radius: 9px; border: 1px solid #e6dccf; padding: 0.6rem 0.7rem;
}
.capture-file {
  display: flex; align-items: center; justify-content: center;
  min-height: 86px;
  border: 1px dashed #d8c8b6;
  border-radius: 10px;
  cursor: pointer;
  color: #7a6f65;
  font-size: 0.85rem;
  padding: 0.8rem;
}
.capture-footer {
  display: flex; align-items: center; justify-content: space-between; gap: 0.8rem;
  margin-top: 0.8rem; flex-wrap: wrap;
}
.capture-hint { margin: 0.3rem 0 0; font-size: 0.75rem; color: #8a7f75; }
.capture-error {
  margin-top: 0.6rem; padding: 0.5rem 0.7rem;
  background: #fde8e4; color: #a33a26; border-radius: 8px; font-size: 0.8rem;
}
@media (max-width: 640px) {
  .capture-mode { flex: 1 1 30%; justify-content: center; }
}
</style>
