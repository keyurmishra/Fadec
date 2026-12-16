/*
  Sending one file as a form upload, with the same result shape as the API
  clients. The size is checked here first only to spare a slow upload that
  the server would refuse anyway: the server's check is the one that counts.
*/
import { MAX_FILE_BYTES } from '../contracts/files'
import type { ApiResult } from './api-client'

export async function uploadFile<T>(url: string, file: File): Promise<ApiResult<T>> {
  if (file.size > MAX_FILE_BYTES) {
    const error = `Files can be up to ${MAX_FILE_BYTES / 1024 / 1024} MB. This one is ${formatBytes(file.size)}.`
    return { ok: false, status: 413, error, fieldErrors: { file: error } }
  }
  const form = new FormData()
  form.append('file', file)
  try {
    const res = await fetch(url, { method: 'POST', credentials: 'same-origin', body: form })
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) {
      const fieldErrors = (json.fieldErrors as Record<string, string>) ?? undefined
      return { ok: false, status: res.status, error: typeof json.error === 'string' ? json.error : 'The upload did not go through. Please try again.', fieldErrors }
    }
    return { ok: true, data: json as T }
  } catch {
    return { ok: false, status: 0, error: 'We could not reach the service. Check your connection and try again.' }
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}
