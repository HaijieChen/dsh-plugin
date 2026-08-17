import { pickPrimary } from './pick.ts'
import type { UsageSnapshot, UsageStatus, UsageWindow } from './types.ts'

export function emptySnapshot(
  status: UsageStatus,
  message: string | null = null,
  extra: Partial<UsageSnapshot> = {},
): UsageSnapshot {
  return {
    status,
    windows: [],
    primary: null,
    message,
    fetchedAt: null,
    email: null,
    ...extra,
  }
}

export function parseUsage(body: unknown, nowIso: string): UsageSnapshot {
  if (!isRecord(body)) {
    return emptySnapshot('unavailable', '用量响应已变化', { fetchedAt: nowIso })
  }
  const rate = isRecord(body['rate_limit']) ? body['rate_limit'] : {}
  const windows = [
    windowFrom(rate['primary_window'], 'primary'),
    windowFrom(rate['secondary_window'], 'secondary'),
  ].filter((window): window is UsageWindow => window !== null)

  if (windows.length === 0) {
    return emptySnapshot('unavailable', '用量响应已变化', {
      fetchedAt: nowIso,
      email: stringOrNull(body['email']),
    })
  }

  return emptySnapshot('ok', null, {
    windows,
    primary: pickPrimary(windows),
    fetchedAt: nowIso,
    email: stringOrNull(body['email']),
  })
}

function windowFrom(raw: unknown, id: string): UsageWindow | null {
  if (!isRecord(raw)) return null
  const percent = finiteNumber(raw['used_percent'])
  if (percent === null) return null
  const seconds = finiteNumber(raw['limit_window_seconds'])
  const resetAt = typeof raw['reset_at'] === 'number' && Number.isFinite(raw['reset_at'])
    ? new Date(raw['reset_at'] * 1000).toISOString()
    : null
  return {
    id,
    label: labelFromSeconds(seconds),
    percent: Math.round(percent),
    used: null,
    limit: null,
    resetsAt: resetAt,
  }
}

function labelFromSeconds(seconds: number | null): string {
  if (seconds === null) return '额度窗口'
  if (seconds >= 18_000 && seconds <= 21_600) return '5小时窗'
  if (seconds >= 86_000 && seconds <= 90_000) return '日额度'
  if (seconds >= 600_000 && seconds <= 620_000) return '周额度'
  if (seconds >= 2_500_000 && seconds <= 2_800_000) return '月额度'
  return '额度窗口'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}
