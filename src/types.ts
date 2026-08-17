export type UsageStatus = 'ok' | 'logged-out' | 'expired' | 'unavailable' | 'logging-in'

export type UsageCycle = 'weekly' | 'monthly' | 'unknown'

export interface UsageSnapshot {
  status: UsageStatus
  percent: number | null
  used: number | null
  limit: number | null
  resetsAt: string | null
  cycle: UsageCycle
  tier: string | null
  message: string | null
  fetchedAt: string | null
  email: string | null
}

export interface GrokAuthEntry {
  recordKey: string
  key: string
  refreshToken: string | null
  expiresAt: string | null
  email: string | null
  principalType: string | null
  oidcIssuer: string
  oidcClientId: string | null
  raw: Record<string, unknown>
}
