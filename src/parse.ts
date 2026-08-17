import type { UsageCycle, UsageSnapshot, UsageStatus } from './types.ts'

export function emptySnapshot(
  status: UsageStatus,
  message: string | null = null,
  extra: Partial<UsageSnapshot> = {},
): UsageSnapshot {
  return {
    status,
    percent: null,
    used: null,
    limit: null,
    resetsAt: null,
    cycle: 'unknown',
    tier: null,
    message,
    fetchedAt: null,
    email: null,
    ...extra,
  }
}

export function isTeamPrincipal(entry: unknown): boolean {
  return isRecord(entry) && entry['principal_type'] === 'team'
}

export function parseBilling(body: unknown, nowIso: string): UsageSnapshot {
  if (!isRecord(body)) {
    return emptySnapshot('unavailable', 'billing 响应已变化', { fetchedAt: nowIso })
  }
  const config = isRecord(body['config']) ? body['config'] : body
  const used = firstFinite([
    nestedVal(config['used']),
    nestedVal(isRecord(config['usage']) ? config['usage']['totalUsed'] : undefined),
  ])
  const limit = firstFinite([nestedVal(config['monthlyLimit'])])
  const percentDirect = finiteNumber(config['creditUsagePercent'])
  const startIso = firstIso([
    config['billingPeriodStart'],
    isRecord(config['currentPeriod']) ? config['currentPeriod']['start'] : undefined,
  ])
  const endIso = firstIso([
    isRecord(config['currentPeriod']) ? config['currentPeriod']['end'] : undefined,
    config['billingPeriodEnd'],
  ])
  const hasPeriod = endIso !== null

  let percent: number | null = null
  let resolvedUsed = used
  if (percentDirect !== null) {
    percent = Math.round(percentDirect)
  } else if (used !== null && limit !== null && limit > 0 && used >= 0) {
    percent = Math.round((used / limit) * 100)
  } else if (hasPeriod && used === null && limit === null) {
    percent = 0
    resolvedUsed = 0
  }

  if (percent === null) {
    return emptySnapshot('unavailable', 'billing 响应已变化', { fetchedAt: nowIso })
  }

  return emptySnapshot('ok', null, {
    percent,
    used: resolvedUsed,
    limit,
    resetsAt: endIso,
    cycle: detectCycle(startIso, endIso, periodType(config)),
    fetchedAt: nowIso,
  })
}

export function detectCycle(
  startIso: string | null,
  endIso: string | null,
  periodTypeName: string | null = null,
): UsageCycle {
  if (periodTypeName === 'USAGE_PERIOD_TYPE_WEEKLY') return 'weekly'
  if (periodTypeName === 'USAGE_PERIOD_TYPE_MONTHLY') return 'monthly'
  if (startIso === null || endIso === null) return 'unknown'
  const start = Date.parse(startIso)
  const end = Date.parse(endIso)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 'unknown'
  const days = (end - start) / 86_400_000
  if (days >= 6 && days <= 8) return 'weekly'
  if (days >= 27 && days <= 32) return 'monthly'
  return 'unknown'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function nestedVal(value: unknown): number | null {
  if (isRecord(value)) return finiteNumber(value['val'])
  return finiteNumber(value)
}

function firstFinite(values: Array<number | null>): number | null {
  for (const value of values) {
    if (value !== null) return value
  }
  return null
}

function periodType(config: Record<string, unknown>): string | null {
  const current = isRecord(config['currentPeriod']) ? config['currentPeriod']['type'] : undefined
  return typeof current === 'string' ? current : null
}

function firstIso(values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value !== 'string' || value.length === 0) continue
    const ms = Date.parse(value)
    if (!Number.isFinite(ms)) continue
    return new Date(ms).toISOString()
  }
  return null
}
