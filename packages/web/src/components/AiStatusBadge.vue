<template>
  <button
    type="button"
    class="ai-status-badge"
    :class="`ai-status-${summary.tone}`"
    :title="title"
    data-testid="ai-status-badge"
    @click.stop="open = true"
  >
    <span class="ai-status-dot" aria-hidden="true"></span>
    <span>{{ summary.label }}</span>
  </button>

  <AiSetupGuide :open="open" :status="aiStore.status" @close="open = false" />
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useAiStore } from '@/stores/ai'
import { engineReasonText, summarizeAiStatus, type AiEngineStatus } from '@/utils/ai-status'
import AiSetupGuide from './AiSetupGuide.vue'

const aiStore = useAiStore()
const open = ref(false)
const summary = computed(() => summarizeAiStatus(aiStore.status))

const title = computed(() => {
  if (!aiStore.status) return 'AI 状态检测中'
  const status = aiStore.status
  const entries: Array<[string, AiEngineStatus]> = [
    ['文字识别', status.engines.fill],
    ['截图识别', status.engines.vision],
    ['发票 OCR', status.engines.ocr],
  ]
  return entries
    .map(([label, engine]) => `${label}：${engineReasonText(engine)}`)
    .join('；')
})

onMounted(() => {
  void aiStore.refresh()
})
</script>

<style scoped>
.ai-status-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  border: 1px solid transparent;
  border-radius: 999px;
  padding: 0.16rem 0.6rem;
  font-size: 0.74rem;
  font-weight: 600;
  cursor: pointer;
  background: #f1ebe3;
  color: #7a6f65;
}
.ai-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}
.ai-status-unknown {
  background: #f1ebe3;
  color: #8a7f75;
}
.ai-status-ready {
  background: #e6f4ea;
  color: #2f7d4f;
  border-color: #cbe9d6;
}
.ai-status-partial {
  background: #fdf1d6;
  color: #9a6a08;
  border-color: #f4e2b8;
}
.ai-status-off {
  background: #f3e7e4;
  color: #a4452f;
  border-color: #ecd3cc;
}
</style>
