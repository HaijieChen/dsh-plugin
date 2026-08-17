import { describe, expect, it } from 'vitest'
import { pickPrimary } from '../src/pick.ts'
import type { UsageWindow } from '../src/types.ts'

const weekly: UsageWindow = {
  id: 'primary',
  label: '周额度',
  percent: 40,
  used: null,
  limit: null,
  resetsAt: '2026-08-24T00:00:00.000Z',
}

const hourly: UsageWindow = {
  id: 'secondary',
  label: '5小时窗',
  percent: 80,
  used: null,
  limit: null,
  resetsAt: '2026-08-17T17:00:00.000Z',
}

describe('pickPrimary', () => {
  it('selects the higher used percent', () => {
    expect(pickPrimary([weekly, hourly])?.id).toBe('secondary')
  })

  it('breaks a percent tie with the nearer reset', () => {
    const other: UsageWindow = { ...hourly, id: 'other', percent: 40, resetsAt: '2026-08-18T00:00:00.000Z' }
    expect(pickPrimary([weekly, other])?.id).toBe('other')
  })

  it('returns null for an empty list', () => {
    expect(pickPrimary([])).toBeNull()
  })
})
