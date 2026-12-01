<template>
  <span class="confidence-chip" :class="`confidence-${level}`" :title="tooltip">
    {{ label }}
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ confidence: number }>()

const level = computed(() => {
  if (props.confidence >= 0.8) return 'high'
  if (props.confidence >= 0.5) return 'medium'
  return 'low'
})

const label = computed(() => ({ high: '高', medium: '中', low: '低' })[level.value])

const tooltip = computed(() => `置信度：${label.value}（${Math.round(props.confidence * 100)}%）`)
</script>

<style scoped>
.confidence-chip {
  display: inline-block;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 0.72rem;
  white-space: nowrap;
}
.confidence-high { background: #e6f4ea; color: #2f7d4f; }
.confidence-medium { background: #fdf1d6; color: #9a6a08; }
.confidence-low { background: #fde8e4; color: #a33a26; }
</style>
