import { describe, expect, it } from 'vitest'
import { emptySnapshot, isTeamPrincipal, parseBilling } from '../src/parse.ts'

const NOW = '2026-08-17T12:00:00.000Z'

describe('parseBilling', () => {
  it('uses creditUsagePercent when it is a finite number', () => {
    const snapshot = parseBilling({
      config: {
        creditUsagePercent: 37.4,
        used: { val: 4277 },
        monthlyLimit: { val: 60000 },
        billingPeriodStart: '2026-08-01T00:00:00+00:00',
        billingPeriodEnd: '2026-09-01T00:00:00+00:00',
      },
    }, NOW)

    expect(snapshot.status).toBe('ok')
    expect(snapshot.percent).toBe(37)
    expect(snapshot.used).toBe(4277)
    expect(snapshot.limit).toBe(60000)
    expect(snapshot.resetsAt).toBe('2026-09-01T00:00:00.000Z')
    expect(snapshot.cycle).toBe('monthly')
    expect(snapshot.fetchedAt).toBe(NOW)
    expect(snapshot.message).toBeNull()
  })

  it('computes percent from used.val and monthlyLimit.val', () => {
    const snapshot = parseBilling({
      config: {
        used: { val: 150 },
        monthlyLimit: { val: 600 },
        billingPeriodEnd: '2026-08-24T00:00:00Z',
        billingPeriodStart: '2026-08-17T00:00:00Z',
      },
    }, NOW)

    expect(snapshot.status).toBe('ok')
    expect(snapshot.percent).toBe(25)
    expect(snapshot.cycle).toBe('weekly')
  })

  it('falls back to usage.totalUsed when used is missing', () => {
    const snapshot = parseBilling({
      config: {
        usage: { totalUsed: { val: 10 } },
        monthlyLimit: { val: 100 },
        currentPeriod: {
          start: '2026-08-01T00:00:00Z',
          end: '2026-09-01T00:00:00Z',
        },
      },
    }, NOW)

    expect(snapshot.percent).toBe(10)
    expect(snapshot.used).toBe(10)
    expect(snapshot.resetsAt).toBe('2026-09-01T00:00:00.000Z')
  })

  it('treats a parseable period with no usage fields as zero percent', () => {
    const snapshot = parseBilling({
      config: {
        billingPeriodStart: '2026-08-01T00:00:00Z',
        billingPeriodEnd: '2026-09-01T00:00:00Z',
      },
    }, NOW)

    expect(snapshot.status).toBe('ok')
    expect(snapshot.percent).toBe(0)
    expect(snapshot.used).toBe(0)
    expect(snapshot.limit).toBeNull()
  })

  it('treats used=0 with a positive limit as zero percent', () => {
    const snapshot = parseBilling({
      config: {
        used: { val: 0 },
        monthlyLimit: { val: 60000 },
        billingPeriodEnd: '2026-09-01T00:00:00Z',
      },
    }, NOW)

    expect(snapshot.status).toBe('ok')
    expect(snapshot.percent).toBe(0)
    expect(snapshot.used).toBe(0)
    expect(snapshot.limit).toBe(60000)
  })

  it('marks an unrecognizable body as unavailable', () => {
    const snapshot = parseBilling({ foo: 1 }, NOW)
    expect(snapshot.status).toBe('unavailable')
    expect(snapshot.percent).toBeNull()
    expect(snapshot.message).toBe('billing 响应已变化')
  })

  it('uses currentPeriod.type for weekly vs monthly', () => {
    const weekly = parseBilling({
      config: {
        creditUsagePercent: 3,
        currentPeriod: {
          type: 'USAGE_PERIOD_TYPE_WEEKLY',
          start: '2026-08-01T00:00:00Z',
          end: '2026-08-20T00:00:00Z',
        },
      },
    }, NOW)
    const monthly = parseBilling({
      config: {
        creditUsagePercent: 3,
        currentPeriod: {
          type: 'USAGE_PERIOD_TYPE_MONTHLY',
          start: '2026-08-01T00:00:00Z',
          end: '2026-09-01T00:00:00Z',
        },
      },
    }, NOW)
    expect(weekly.cycle).toBe('weekly')
    expect(monthly.cycle).toBe('monthly')
  })

  it('marks non-objects as unavailable', () => {
    expect(parseBilling(null, NOW).status).toBe('unavailable')
    expect(parseBilling('nope', NOW).status).toBe('unavailable')
  })
})

describe('isTeamPrincipal', () => {
  it('detects team principals', () => {
    expect(isTeamPrincipal({ principal_type: 'team' })).toBe(true)
    expect(isTeamPrincipal({ principal_type: 'user' })).toBe(false)
    expect(isTeamPrincipal(null)).toBe(false)
  })
})

describe('emptySnapshot', () => {
  it('fills nullable fields', () => {
    const snapshot = emptySnapshot('logged-out', '请先登录')
    expect(snapshot.status).toBe('logged-out')
    expect(snapshot.message).toBe('请先登录')
    expect(snapshot.percent).toBeNull()
    expect(snapshot.email).toBeNull()
  })
})
