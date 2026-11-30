import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api/index'
import { aiStatusShouldRefresh, type AiStatus } from '@/utils/ai-status'

export const useAiStore = defineStore('ai', () => {
  const status = ref<AiStatus | null>(null)
  const loading = ref(false)
  const error = ref('')
  let inFlight: Promise<void> | null = null

  async function refresh(force = false): Promise<void> {
    if (!force && !aiStatusShouldRefresh(status.value?.checkedAt ?? null, Date.now())) return
    if (inFlight) return inFlight

    loading.value = true
    error.value = ''
    inFlight = api
      .get('/ai/status')
      .then((res) => {
        status.value = res.data as AiStatus
      })
      .catch((cause: any) => {
        error.value = cause?.response?.data?.error?.message || 'AI 状态获取失败'
      })
      .finally(() => {
        loading.value = false
        inFlight = null
      })

    return inFlight
  }

  return { status, loading, error, refresh }
})
