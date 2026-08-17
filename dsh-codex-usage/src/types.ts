export type UsageStatus = 'ok' | 'logged-out' | 'expired' | 'unavailable' | 'logging-in'

export interface UsageWindow {
  id: string
  label: string
  percent: number
  used: number | null
  limit: number | null
  resetsAt: string | null
}

export interface UsageSnapshot {
  status: UsageStatus
  windows: UsageWindow[]
  primary: UsageWindow | null
  message: string | null
  fetchedAt: string | null
  email: string | null
}

export interface CodexAuthEntry {
  accessToken: string
  refreshToken: string | null
  accountId: string | null
  lastRefresh: string | null
  email: string | null
  raw: Record<string, unknown>
}
