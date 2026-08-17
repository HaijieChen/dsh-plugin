import { describe, expect, it } from 'vitest'
import { badgeTone, formatBadgeLabel } from '../src/format.ts'
import { emptySnapshot } from '../src/parse.ts'

const NOW = '2026-08-17T12:00:00.000Z'

describe('formatBadgeLabel', () => {
  it('uses the primary window percent and countdown', () => {
    const snapshot = emptySnapshot('ok', null, {
      primary: {
        id: 'primary',
        label: '周额度',
        percent: 87,
        used: null,
        limit: null,
        resetsAt: '2026-08-20T12:00:00.000Z',
      },
    })
    expect(formatBadgeLabel(snapshot, NOW)).toBe('Codex 87% · 3天后重置')
    expect(badgeTone(87)).toBe('danger')
  })

  it('labels login states', () => {
    expect(formatBadgeLabel(emptySnapshot('logged-out'), NOW)).toBe('Codex 需登录')
    expect(formatBadgeLabel(emptySnapshot('logging-in'), NOW)).toBe('Codex 登录中')
    expect(formatBadgeLabel(emptySnapshot('unavailable'), NOW)).toBe('Codex --')
  })
})
