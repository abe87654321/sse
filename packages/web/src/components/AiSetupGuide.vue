<template>
  <div v-if="open" class="ai-guide-overlay" data-testid="ai-setup-guide" @click.self="$emit('close')">
    <div class="ai-guide" role="dialog" aria-modal="true" aria-labelledby="ai-guide-title">
      <header class="ai-guide-header">
        <h3 id="ai-guide-title" class="font-heading">AI 能力状态</h3>
        <button type="button" class="ai-guide-close" aria-label="关闭" @click="$emit('close')">×</button>
      </header>

      <p class="ai-guide-lead">{{ lead }}</p>

      <ul v-if="status" class="ai-guide-list">
        <li v-for="item in engines" :key="item.key" class="ai-guide-item">
          <span class="ai-guide-engine">{{ item.status.label }}</span>
          <span class="ai-guide-state" :class="`state-${item.status.state}`">
            {{ stateText(item.status) }}
          </span>
          <span v-if="item.status.state !== 'ready'" class="ai-guide-reason">
            {{ reasonText(item.status) }}
          </span>
        </li>
      </ul>

      <p class="ai-guide-foot">
        员工可先手动填写并提交；如需启用 AI，请联系系统管理员在「系统管理 → AI 引擎」中配置。
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { engineReasonText, type AiEngineStatus, type AiStatus } from '@/utils/ai-status'

const props = defineProps<{ open: boolean; status: AiStatus | null }>()
const emit = defineEmits<{ close: [] }>()

function onKeydown(event: KeyboardEvent) {
  if (props.open && event.key === 'Escape') emit('close')
}

onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))

const engines = computed(() => {
  if (!props.status) return []
  const { fill, vision, ocr } = props.status.engines
  return [
    { key: 'fill', status: fill },
    { key: 'vision', status: vision },
    { key: 'ocr', status: ocr },
  ]
})

const lead = computed(() =>
  props.status
    ? '以下为各 AI 入口的当前状态。未启用的入口需要管理员在系统管理中配置后再使用。'
    : '正在获取 AI 状态…',
)

function stateText(engine: AiEngineStatus): string {
  if (engine.state === 'ready') return '可用'
  if (engine.state === 'degraded') return '上次失败'
  return '未启用'
}

function reasonText(engine: AiEngineStatus): string {
  return engineReasonText(engine)
}
</script>

<style scoped>
.ai-guide-overlay {
  position: fixed;
  inset: 0;
  background: rgba(28, 22, 18, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  z-index: 60;
}
.ai-guide {
  width: min(420px, 100%);
  background: #fffdf9;
  border-radius: 14px;
  padding: 1.1rem 1.2rem 1.2rem;
  box-shadow: 0 18px 48px rgba(60, 40, 20, 0.28);
}
.ai-guide-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.ai-guide-header h3 {
  margin: 0;
  font-size: 1rem;
}
.ai-guide-close {
  border: none;
  background: transparent;
  font-size: 1.4rem;
  line-height: 1;
  cursor: pointer;
  color: #9a8f85;
}
.ai-guide-lead {
  margin: 0.6rem 0 0.8rem;
  color: #6b625a;
  font-size: 0.85rem;
}
.ai-guide-list {
  list-style: none;
  margin: 0 0 0.9rem;
  padding: 0;
  display: grid;
  gap: 0.5rem;
}
.ai-guide-item {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 0.15rem 0.6rem;
  padding: 0.55rem 0.65rem;
  border: 1px solid #f0e6da;
  border-radius: 9px;
}
.ai-guide-engine {
  font-weight: 600;
  font-size: 0.86rem;
}
.ai-guide-state {
  font-size: 0.78rem;
  padding: 0.05rem 0.5rem;
  border-radius: 999px;
  background: #eee7de;
  color: #7a6f65;
}
.ai-guide-state.state-ready {
  background: #e6f4ea;
  color: #2f7d4f;
}
.ai-guide-state.state-degraded {
  background: #fdf1d6;
  color: #9a6a08;
}
.ai-guide-reason {
  grid-column: 1 / -1;
  font-size: 0.76rem;
  color: #9a6a08;
}
.ai-guide-foot {
  margin: 0;
  font-size: 0.78rem;
  color: #8a7f75;
  line-height: 1.5;
}
</style>
