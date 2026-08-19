import type { UsageSnapshot } from './types.ts'

export const MODEL_AUTH_EXPIRED = '模型登录已过期，请重新登录'

export function everythingOAuthExpired(document: unknown, keys: readonly string[], now: number): boolean {
  if (!isRecord(document)) return false
  const credentials = isRecord(document['credentials']) ? document['credentials'] : {}
  for (const key of keys) {
    const credential = credentials[key]
    if (!isRecord(credential) || credential['type'] !== 'oauth') continue
    const expires = toExpiryMs(credential['expires'])
    if (expires !== null && expires <= now) return true
  }
  return false
}

export function overlayModelAuth(snapshot: UsageSnapshot, expired: boolean, message: string): UsageSnapshot {
  if (!expired) return snapshot
  if (snapshot.status === 'logged-out' || snapshot.status === 'logging-in') return snapshot
  return { ...snapshot, status: 'expired', message }
}

function toExpiryMs(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return value < 1e12 ? value * 1000 : value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
