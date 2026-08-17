import type { UsageWindow } from './types.ts'

export function pickPrimary(windows: UsageWindow[]): UsageWindow | null {
  if (windows.length === 0) return null
  return windows.reduce((best, current) => {
    if (current.percent > best.percent) return current
    if (current.percent < best.percent) return best
    const currentReset = current.resetsAt === null ? Number.POSITIVE_INFINITY : Date.parse(current.resetsAt)
    const bestReset = best.resetsAt === null ? Number.POSITIVE_INFINITY : Date.parse(best.resetsAt)
    if (currentReset < bestReset) return current
    return best
  })
}
