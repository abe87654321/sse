<template>
  <span class="verification-badge" :class="`vb-${riskClass}`" :title="title">{{ label }}</span>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  risk?: string | null
  count?: number
}>(), {
  risk: null,
  count: 0,
})

const riskClass = computed(() => props.risk || 'pending')

const label = computed(() => {
  switch (props.risk) {
    case 'pass': return '通过'
    case 'warning': return `${props.count || 0} 项提醒`
    case 'blocked': return `${props.count || 1} 项阻断`
    case 'unverified': return '未识别'
    default: return '核对中'
  }
})

const title = computed(() => {
  switch (props.risk) {
    case 'pass': return '发票核对通过'
    case 'warning': return '存在核对差异，提交后审批人可见'
    case 'blocked': return '存在阻断性差异，需先修改'
    case 'unverified': return '发票未识别，审批人可人工查看'
    default: return '未核对'
  }
})
</script>

<style scoped>
.verification-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 0.78rem;
  font-weight: 600;
  background: var(--bg-warm);
  color: var(--text-muted);
}
.vb-pass { background: var(--accent-mint-bg); color: #2b7a3d; }
.vb-warning { background: var(--accent-orange-bg); color: var(--accent-orange); }
.vb-blocked { background: var(--accent-coral-bg); color: var(--accent-coral); }
.vb-unverified { background: var(--bg-warm); color: var(--text-secondary); }
</style>
