<template>
  <div v-if="open" class="capture-sheet-overlay" data-testid="capture-review-sheet" @click.self="$emit('cancel')">
    <section class="capture-sheet" role="dialog" aria-modal="true" aria-labelledby="capture-sheet-title">
      <header class="capture-sheet-header">
        <div>
          <h3 id="capture-sheet-title" class="font-heading">AI 识别结果</h3>
          <p class="capture-sheet-meta">
            {{ rows.length }} 条 · {{ warningCount }} 个提醒
          </p>
        </div>
        <button type="button" class="capture-close" aria-label="关闭" @click="$emit('cancel')">×</button>
      </header>

      <p v-if="result?.items[0]?.source?.text" class="capture-source">
        原文：{{ result.items[0].source.text }}
      </p>

      <ul class="capture-rows">
        <li v-for="(row, index) in rows" :key="index" class="capture-row">
          <div class="capture-row-main">
            <span class="capture-index">#{{ index + 1 }}</span>
            <select v-model="row.categoryId" class="capture-select">
              <option value="">请选择类别</option>
              <option v-for="category in categories" :key="category.id" :value="category.id">
                {{ category.name }}
              </option>
            </select>
            <input v-model.number="row.amount" type="number" min="0" step="0.01" class="capture-amount" />
            <input v-model="row.expenseDate" type="date" class="capture-date" />
            <input v-model="row.description" type="text" class="capture-description" placeholder="说明" />
          </div>
          <div class="capture-row-meta">
            <ConfidenceChip :confidence="result?.items[index]?.confidence ?? 0.5" />
            <span v-if="result?.items[index]?.source?.kind" class="capture-origin">
              来源：{{ originText(result!.items[index]) }}
            </span>
            <span v-if="isUnknown(index)" class="capture-unknown" data-test="capture-unknown">
              类别未识别，请选择
            </span>
          </div>
        </li>
      </ul>

      <label class="capture-title-field">
        <span>标题</span>
        <input v-model="title" type="text" placeholder="未命名报销" />
      </label>

      <footer class="capture-actions">
        <button type="button" class="btn-secondary" data-test="capture-cancel" @click="$emit('cancel')">取消</button>
        <button
          type="button"
          class="btn-primary"
          data-test="capture-apply"
          :disabled="!canApply"
          @click="apply"
        >全部填入 →</button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ConfidenceChip from './ConfidenceChip.vue'
import type { CaptureItem, CaptureResult } from '../types/ai-capture'

const props = defineProps<{
  open: boolean
  result: CaptureResult | null
  categories: Array<{ id: string; name: string }>
}>()

const emit = defineEmits<{
  apply: [payload: {
    title: string
    items: Array<{ categoryId: string; amount: number; expenseDate: string; description: string }>
  }]
  cancel: []
}>()

function onKeydown(event: KeyboardEvent) {
  if (props.open && event.key === 'Escape') emit('cancel')
}

onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))

interface Row {
  categoryId: string
  amount: number
  expenseDate: string
  description: string
}

const rows = ref<Row[]>([])
const title = ref('')

function resetFromResult() {
  const result = props.result
  title.value = result?.titleSuggestion || ''
  rows.value = (result?.items ?? []).map((item: CaptureItem) => ({
    categoryId: item.categoryId || '',
    amount: item.amount,
    expenseDate: item.expenseDate,
    description: item.description,
  }))
}

const activeRunId = ref<string | null>(null)

watch(
  () => [props.open, props.result?.runId ?? null] as const,
  ([open, runId]) => {
    if (!open) {
      activeRunId.value = null
      return
    }
    if (activeRunId.value !== runId || rows.value.length === 0) {
      resetFromResult()
      activeRunId.value = runId
    }
  },
  { immediate: true },
)

const warningCount = computed(() => props.result?.warnings.length ?? 0)
const canApply = computed(() =>
  rows.value.length > 0
  && rows.value.every((row) => !!row.categoryId && row.amount > 0 && !!row.expenseDate),
)

function isUnknown(index: number): boolean {
  return props.result?.items[index]?.categoryId == null
}

function originText(item: CaptureItem): string {
  if (item.source?.kind === 'invoice') return `发票第 ${item.source.page ?? 1} 页`
  if (item.source?.kind === 'image') return '截图'
  return item.source?.text ? `原文“${item.source.text}”` : '文字'
}

function apply() {
  if (!canApply.value) return
  emit('apply', {
    title: title.value.trim(),
    items: rows.value.map((row) => ({
      categoryId: row.categoryId,
      amount: row.amount,
      expenseDate: row.expenseDate,
      description: row.description,
    })),
  })
}
</script>

<style scoped>
.capture-sheet-overlay {
  position: fixed;
  inset: 0;
  background: rgba(28, 22, 18, 0.4);
  display: flex;
  justify-content: flex-end;
  z-index: 60;
}
.capture-sheet {
  width: min(560px, 100%);
  height: 100%;
  overflow-y: auto;
  background: #fffdf9;
  padding: 1.1rem 1.2rem 1.4rem;
  box-shadow: -12px 0 40px rgba(60, 40, 20, 0.2);
}
.capture-sheet-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
}
.capture-sheet-header h3 { margin: 0; font-size: 1.05rem; }
.capture-sheet-meta { margin: 0.2rem 0 0; color: #8a7f75; font-size: 0.78rem; }
.capture-close {
  border: none; background: transparent; font-size: 1.5rem; line-height: 1; cursor: pointer; color: #9a8f85;
}
.capture-source {
  margin: 0.7rem 0;
  padding: 0.6rem 0.7rem;
  background: #f7f1e9;
  border-radius: 8px;
  font-size: 0.82rem;
  color: #5f554c;
}
.capture-rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.7rem; }
.capture-row { border: 1px solid #f0e6da; border-radius: 10px; padding: 0.6rem 0.7rem; }
.capture-row-main {
  display: grid;
  grid-template-columns: auto 1.1fr 0.8fr 1fr 1.4fr;
  gap: 0.4rem;
  align-items: center;
}
.capture-index { font-size: 0.78rem; color: #9a8f85; }
.capture-select, .capture-amount, .capture-date, .capture-description {
  width: 100%; min-width: 0; font-size: 0.82rem;
}
.capture-row-meta {
  display: flex; align-items: center; gap: 0.5rem; margin-top: 0.35rem; flex-wrap: wrap;
  font-size: 0.75rem; color: #8a7f75;
}
.capture-unknown { color: #a33a26; }
.capture-title-field { display: flex; align-items: center; gap: 0.6rem; margin: 1rem 0; font-size: 0.82rem; }
.capture-title-field input { flex: 1; }
.capture-actions { display: flex; justify-content: flex-end; gap: 0.6rem; }
@media (max-width: 640px) {
  .capture-sheet { width: 100%; }
  .capture-row-main { grid-template-columns: 1fr 1fr; }
  .capture-index { display: none; }
}
</style>
