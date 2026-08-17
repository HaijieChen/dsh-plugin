import type { UsageSnapshot } from '../types.ts'
import { LOGIN_CANCEL_PATH, LOGIN_PATH, REFRESH_PATH, STATUS_PATH } from '../paths.ts'

export async function fetchStatus(): Promise<UsageSnapshot> {
  return jsonRequest(STATUS_PATH, 'GET')
}

export async function refreshStatus(): Promise<UsageSnapshot> {
  return jsonRequest(REFRESH_PATH, 'POST')
}

export async function startLogin(): Promise<UsageSnapshot & { started?: boolean; error?: string }> {
  return jsonRequest(LOGIN_PATH, 'POST')
}

export async function cancelLogin(): Promise<UsageSnapshot> {
  return jsonRequest(LOGIN_CANCEL_PATH, 'POST')
}

async function jsonRequest<T>(path: string, method: 'GET' | 'POST'): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { accept: 'application/json' },
  })
  const value: unknown = await response.json().catch(() => undefined)
  if (!response.ok) {
    const message = typeof value === 'object' && value !== null && 'error' in value && typeof value.error === 'string'
      ? value.error
      : `HTTP ${response.status}`
    throw new Error(message)
  }
  return value as T
}
