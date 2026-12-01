<template>
  <ul v-if="checks.length" class="verification-diff">
    <li
      v-for="(check, index) in checks"
      :key="`${check.key}-${index}`"
      class="diff-row"
      :class="{ 'diff-error': check.severity === 'error' }"
    >
      <span class="diff-label">{{ check.label || check.key }}</span>
      <span v-if="check.expected !== undefined || check.actual !== undefined" class="diff-values">
        <template v-if="check.expected !== undefined">期望 {{ format(check.expected) }}</template>
        <template v-if="check.expected !== undefined && check.actual !== undefined"> / </template>
        <template v-if="check.actual !== undefined">实际 {{ format(check.actual) }}</template>
      </span>
      <span v-if="check.message" class="diff-message">{{ check.message }}</span>
    </li>
  </ul>
</template>

<script setup lang="ts">
export interface DiffCheck {
  key: string
  label?: string
  severity?: string
  expected?: string | number
  actual?: string | number
  message?: string
}

withDefaults(defineProps<{ checks?: DiffCheck[] }>(), { checks: () => [] })

function format(value: string | number): string {
  if (typeof value === 'number') return `¥${value.toFixed(2)}`
  return String(value)
}
</script>

<style scoped>
.verification-diff {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.diff-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
  font-size: 0.82rem;
  color: var(--text-secondary);
}
.diff-error { color: var(--accent-coral); }
.diff-label { font-weight: 600; }
.diff-values { color: inherit; }
.diff-message { color: var(--text-muted); }
.diff-error .diff-message { color: var(--accent-coral); }
</style>
