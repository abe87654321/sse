<template>
  <div class="card policy-check-card" data-test="policy-check">
    <div class="policy-head">
      <h3 class="card-section-title font-heading">政策预检</h3>
      <span class="policy-status" :class="`status-${status || 'unknown'}`">{{ statusLabel }}</span>
    </div>

    <p v-if="degraded" class="policy-degraded">政策检查暂不可用</p>
    <ul v-else-if="checks.length" class="policy-checks">
      <li
        v-for="(check, index) in checks"
        :key="`${check.code}-${index}`"
        class="policy-row"
        :class="`sev-${check.severity}`"
      >
        <span class="policy-label">{{ check.label }}</span>
        <span class="policy-message">{{ check.message }}</span>
        <span v-if="check.policyVersion" class="policy-version">v{{ check.policyVersion }}</span>
      </li>
    </ul>
    <p v-else class="policy-pass">未发现政策问题</p>

    <p v-if="versionsText" class="policy-versions">规则版本：{{ versionsText }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

interface PolicyCheck {
  code: string
  label: string
  severity: 'info' | 'warning' | 'blocking'
  message: string
  policyVersion?: number
}

const props = withDefaults(defineProps<{
  status?: 'pass' | 'warning' | 'blocked' | null
  checks?: PolicyCheck[]
  policyVersions?: Array<{ policyId: string; version: number }>
  degraded?: boolean
}>(), {
  status: null,
  checks: () => [],
  policyVersions: () => [],
  degraded: false,
})

const statusLabel = computed(() => {
  switch (props.status) {
    case 'pass': return '通过'
    case 'warning': return `${props.checks.filter((c) => c.severity === 'warning').length || props.checks.length} 项提醒`
    case 'blocked': return `${props.checks.filter((c) => c.severity === 'blocking').length || 1} 项阻断`
    default: return '未检查'
  }
})

const versionsText = computed(() =>
  props.policyVersions.map((v) => `${v.policyId.slice(0, 6)}…v${v.version}`).join('，')
)
</script>

<style scoped>
.policy-check-card { display: flex; flex-direction: column; gap: 10px; }
.policy-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.policy-head .card-section-title { margin-bottom: 0; padding-bottom: 0; border-bottom: none; }
.policy-status { font-size: 0.8rem; font-weight: 600; padding: 2px 10px; border-radius: 999px; background: var(--bg-warm); color: var(--text-muted); }
.policy-status.status-pass { background: var(--accent-mint-bg); color: #2b7a3d; }
.policy-status.status-warning { background: var(--accent-orange-bg); color: var(--accent-orange); }
.policy-status.status-blocked { background: var(--accent-coral-bg); color: var(--accent-coral); }
.policy-checks { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
.policy-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; font-size: 0.82rem; color: var(--text-secondary); }
.policy-row.sev-blocking { color: var(--accent-coral); }
.policy-row.sev-warning { color: var(--accent-orange); }
.policy-label { font-weight: 600; }
.policy-message { color: inherit; }
.policy-version { font-size: 0.72rem; color: var(--text-muted); }
.policy-pass { font-size: 0.82rem; color: var(--text-muted); }
.policy-degraded { font-size: 0.82rem; color: var(--text-muted); }
.policy-versions { font-size: 0.72rem; color: var(--text-muted); }
</style>
