import { describe, expect, it } from 'vitest'
import { badgeTone, formatBadgeLabel, formatCountdown, formatRemainingLabel, remainingPercent } from '../src/format.ts'
import { emptySnapshot } from '../src/parse.ts'

const NOW = '2026-08-17T12:00:00.000Z'

describe('badgeTone', () => {
  it('uses normal below 60, warn at 60-84, danger at 85+', () => {
    expect(badgeTone(0)).toBe('normal')
    expect(badgeTone(59)).toBe('normal')
    expect(badgeTone(60)).toBe('warn')
    expect(badgeTone(84)).toBe('warn')
    expect(badgeTone(85)).toBe('danger')
    expect(badgeTone(100)).toBe('danger')
  })
})

describe('formatCountdown', () => {
  it('uses minutes under one hour', () => {
    expect(formatCountdown('2026-08-17T12:25:00.000Z', NOW)).toBe('25m后重置')
  })

  it('uses hours under 48 hours', () => {
    expect(formatCountdown('2026-08-18T14:00:00.000Z', NOW)).toBe('26h后重置')
  })

  it('uses days otherwise', () => {
    expect(formatCountdown('2026-08-20T12:00:00.000Z', NOW)).toBe('3天后重置')
  })

  it('returns empty string when reset time is missing or past', () => {
    expect(formatCountdown(null, NOW)).toBe('')
    expect(formatCountdown('2026-08-17T11:00:00.000Z', NOW)).toBe('')
  })
})

describe('remainingPercent', () => {
  it('converts used percent to remaining', () => {
    expect(remainingPercent(87)).toBe(13)
    expect(remainingPercent(0)).toBe(100)
    expect(remainingPercent(100)).toBe(0)
  })
})

describe('formatRemainingLabel', () => {
  it('shows remaining percent and countdown', () => {
    expect(formatRemainingLabel(87, '2026-08-20T12:00:00.000Z', NOW)).toBe('剩余 13% · 3天后重置')
  })
})

describe('formatBadgeLabel', () => {
  it('shows percent and countdown when ok', () => {
    const snapshot = emptySnapshot('ok', null, {
      percent: 37,
      resetsAt: '2026-08-20T12:00:00.000Z',
    })
    expect(formatBadgeLabel(snapshot, NOW)).toBe('Grok 37% · 3天后重置')
  })

  it('omits countdown when it cannot be formatted', () => {
    const snapshot = emptySnapshot('ok', null, { percent: 12, resetsAt: null })
    expect(formatBadgeLabel(snapshot, NOW)).toBe('Grok 12%')
  })

  it('labels login states', () => {
    expect(formatBadgeLabel(emptySnapshot('logged-out'), NOW)).toBe('Grok 需登录')
    expect(formatBadgeLabel(emptySnapshot('expired'), NOW)).toBe('Grok 需登录')
    expect(formatBadgeLabel(emptySnapshot('logging-in'), NOW)).toBe('Grok 登录中')
    expect(formatBadgeLabel(emptySnapshot('unavailable', '网络错误'), NOW)).toBe('Grok --')
  })
})
