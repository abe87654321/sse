<template>
  <span class="approval-risk-badge" :class="`risk-${risk || 'green'}`">{{ label }}</span>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{ risk?: 'green' | 'yellow' | 'red' | null }>(), {
  risk: 'green',
})

const label = computed(() => {
  switch (props.risk) {
    case 'red': return '风险'
    case 'yellow': return '注意'
    default: return '正常'
  }
})
</script>

<style scoped>
.approval-risk-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
}
.risk-green { background: var(--accent-mint-bg); color: #2b7a3d; }
.risk-yellow { background: var(--accent-orange-bg); color: var(--accent-orange); }
.risk-red { background: var(--accent-coral-bg); color: var(--accent-coral); }
</style>
