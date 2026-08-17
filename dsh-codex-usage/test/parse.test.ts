import { describe, expect, it } from 'vitest'
import { parseUsage } from '../src/parse.ts'

const NOW = '2026-08-17T12:00:00.000Z'

describe('parseUsage', () => {
  it('reads the weekly primary window from the wham usage payload', () => {
    const snapshot = parseUsage({
      plan_type: 'pro',
      email: 'user@example.com',
      rate_limit: {
        primary_window: {
          used_percent: 87,
          limit_window_seconds: 604800,
          reset_at: 1787196744,
        },
        secondary_window: null,
      },
    }, NOW)

    expect(snapshot.status).toBe('ok')
    expect(snapshot.windows).toHaveLength(1)
    expect(snapshot.windows[0]?.percent).toBe(87)
    expect(snapshot.windows[0]?.label).toBe('周额度')
    expect(snapshot.windows[0]?.resetsAt).toBe(new Date(1787196744 * 1000).toISOString())
    expect(snapshot.primary?.percent).toBe(87)
    expect(snapshot.email).toBe('user@example.com')
  })

  it('keeps both 5h and weekly windows', () => {
    const snapshot = parseUsage({
      rate_limit: {
        primary_window: {
          used_percent: 20,
          limit_window_seconds: 604800,
          reset_at: 1787196744,
        },
        secondary_window: {
          used_percent: 90,
          limit_window_seconds: 18000,
          reset_at: 1786920000,
        },
      },
    }, NOW)

    expect(snapshot.windows.map(window => window.label)).toEqual(['周额度', '5小时窗'])
    expect(snapshot.primary?.label).toBe('5小时窗')
    expect(snapshot.primary?.percent).toBe(90)
  })

  it('marks a body with no windows as unavailable', () => {
    const snapshot = parseUsage({ plan_type: 'pro' }, NOW)
    expect(snapshot.status).toBe('unavailable')
    expect(snapshot.message).toBe('用量响应已变化')
    expect(snapshot.primary).toBeNull()
  })
})
