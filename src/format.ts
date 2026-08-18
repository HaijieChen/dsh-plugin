import type { UsageSnapshot } from './types.ts'

export type BadgeTone = 'normal' | 'warn' | 'danger'

export function badgeTone(percent: number): BadgeTone {
  if (percent >= 85) return 'danger'
  if (percent >= 60) return 'warn'
  return 'normal'
}

export function formatCountdown(resetsAt: string | null, nowIso: string): string {
  if (resetsAt === null) return ''
  const end = Date.parse(resetsAt)
  const now = Date.parse(nowIso)
  if (!Number.isFinite(end) || !Number.isFinite(now) || end <= now) return ''
  const ms = end - now
  const minute = 60_000
  const hour = 3_600_000
  const day = 86_400_000
  if (ms < hour) return `${Math.max(1, Math.round(ms / minute))}m后重置`
  if (ms < 48 * hour) return `${Math.max(1, Math.round(ms / hour))}h后重置`
  return `${Math.max(1, Math.round(ms / day))}天后重置`
}

export function remainingPercent(usedPercent: number): number {
  return Math.max(0, Math.min(100, 100 - usedPercent))
}

export function formatRemainingLabel(usedPercent: number, resetsAt: string | null, nowIso: string): string {
  const countdown = formatCountdown(resetsAt, nowIso)
  const remaining = remainingPercent(usedPercent)
  return countdown.length > 0 ? `剩余 ${remaining}% · ${countdown}` : `剩余 ${remaining}%`
}

export function formatBadgeLabel(snapshot: UsageSnapshot, nowIso: string): string {
  if (snapshot.status === 'logged-out' || snapshot.status === 'expired') return 'Grok 需登录'
  if (snapshot.status === 'logging-in') return 'Grok 登录中'
  if (snapshot.status !== 'ok' || snapshot.percent === null) return 'Grok --'
  const countdown = formatCountdown(snapshot.resetsAt, nowIso)
  return countdown.length > 0 ? `Grok ${snapshot.percent}% · ${countdown}` : `Grok ${snapshot.percent}%`
}
