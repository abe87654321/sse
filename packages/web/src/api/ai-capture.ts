import api from './index'
import type { CaptureMode, CaptureResult } from '../types/ai-capture'

const CAPTURE_TIMEOUT = 120000

export async function captureText(text: string): Promise<CaptureResult> {
  const { data } = await api.post<CaptureResult>(
    '/ai/capture',
    { mode: 'text', text },
    { timeout: CAPTURE_TIMEOUT },
  )
  return data
}

export async function captureImage(file: File): Promise<CaptureResult> {
  const body = new FormData()
  body.append('mode', 'image')
  body.append('files', file)
  const { data } = await api.post<CaptureResult>('/ai/capture', body, {
    timeout: CAPTURE_TIMEOUT,
  })
  return data
}

export async function captureInvoices(files: File[]): Promise<CaptureResult> {
  const body = new FormData()
  body.append('mode', 'invoice')
  for (const file of files) body.append('files', file)
  const { data } = await api.post<CaptureResult>('/ai/capture', body, {
    timeout: CAPTURE_TIMEOUT,
  })
  return data
}

export function captureByMode(mode: CaptureMode) {
  return mode === 'text' ? captureText : mode === 'image' ? captureImage : captureInvoices
}
