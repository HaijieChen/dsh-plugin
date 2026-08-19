import { describe, expect, it } from 'vitest'
import { emptySnapshot } from '../src/parse.ts'
import { UsageStore } from '../src/store.ts'
import type { GrokAuthEntry } from '../src/types.ts'

const NOW = Date.parse('2026-08-17T12:00:00.000Z')
const entry: GrokAuthEntry = {
  recordKey: 'https://auth.x.ai::c',
  key: 'tok',
  refreshToken: 'ref',
  expiresAt: '2026-08-18T00:00:00.000Z',
  email: 'user@example.com',
  principalType: 'user',
  oidcIssuer: 'https://auth.x.ai',
  oidcClientId: 'c',
  raw: {},
}

describe('UsageStore', () => {
  it('returns cached ok snapshots inside the TTL', async () => {
    let now = NOW
    let fetches = 0
    const store = new UsageStore({
      ttlMs: 300_000,
      now: () => now,
      loadAuth: async () => ({ kind: 'ready', entry }),
      fetchBilling: async () => {
        fetches += 1
        return emptySnapshot('ok', null, { percent: 10, email: 'user@example.com', fetchedAt: new Date(now).toISOString() })
      },
      refreshAuth: async (current) => current,
    })

    const first = await store.getStatus()
    now += 60_000
    const second = await store.getStatus()
    expect(first.percent).toBe(10)
    expect(second.percent).toBe(10)
    expect(fetches).toBe(1)
  })

  it('forces a network fetch on refresh', async () => {
    let fetches = 0
    const store = new UsageStore({
      ttlMs: 300_000,
      now: () => NOW,
      loadAuth: async () => ({ kind: 'ready', entry }),
      fetchBilling: async () => {
        fetches += 1
        return emptySnapshot('ok', null, { percent: fetches, fetchedAt: new Date(NOW).toISOString() })
      },
      refreshAuth: async (current) => current,
    })
    await store.getStatus()
    const next = await store.refresh()
    expect(next.percent).toBe(2)
    expect(fetches).toBe(2)
  })

  it('keeps the last ok snapshot when billing fails', async () => {
    let fail = false
    const store = new UsageStore({
      ttlMs: 0,
      now: () => NOW,
      loadAuth: async () => ({ kind: 'ready', entry }),
      fetchBilling: async () => fail
        ? emptySnapshot('unavailable', 'billing 请求失败（HTTP 500）')
        : emptySnapshot('ok', null, { percent: 22, fetchedAt: new Date(NOW).toISOString() }),
      refreshAuth: async (current) => current,
    })
    await store.getStatus()
    fail = true
    const snapshot = await store.refresh()
    expect(snapshot.status).toBe('ok')
    expect(snapshot.percent).toBe(22)
    expect(snapshot.message).toBe('billing 请求失败（HTTP 500）')
  })

  it('refreshes an expiring token before billing', async () => {
    const expired: GrokAuthEntry = { ...entry, expiresAt: '2026-08-17T12:00:10.000Z' }
    const calls: string[] = []
    const store = new UsageStore({
      ttlMs: 0,
      now: () => NOW,
      loadAuth: async () => ({ kind: 'ready', entry: expired }),
      fetchBilling: async (token) => {
        calls.push(`billing:${token}`)
        return emptySnapshot('ok', null, { percent: 4, fetchedAt: new Date(NOW).toISOString() })
      },
      refreshAuth: async (current) => {
        calls.push('refresh')
        return { ...current, key: 'new-tok', expiresAt: '2026-08-17T13:00:00.000Z' }
      },
    })
    const snapshot = await store.getStatus()
    expect(snapshot.percent).toBe(4)
    expect(calls).toEqual(['refresh', 'billing:new-tok'])
  })

  it('pushes the live token into the model auth store', async () => {
    const synced: string[] = []
    const store = new UsageStore({
      ttlMs: 0,
      now: () => NOW,
      loadAuth: async () => ({ kind: 'ready', entry }),
      fetchBilling: async () => emptySnapshot('ok', null, { percent: 4, fetchedAt: new Date(NOW).toISOString() }),
      refreshAuth: async (current) => current,
      syncModelAuth: async (current) => { synced.push(current.key) },
    })
    await store.getStatus()
    expect(synced).toEqual(['tok'])
  })

  it('marks the snapshot expired when the model oauth token is stale', async () => {
    const store = new UsageStore({
      ttlMs: 0,
      now: () => NOW,
      loadAuth: async () => ({ kind: 'ready', entry }),
      fetchBilling: async () => emptySnapshot('ok', null, { percent: 12, fetchedAt: new Date(NOW).toISOString() }),
      refreshAuth: async (current) => current,
      modelAuthExpired: async () => true,
    })
    const snapshot = await store.getStatus()
    expect(snapshot.status).toBe('expired')
    expect(snapshot.message).toBe('模型登录已过期，请重新登录')
    expect(snapshot.percent).toBe(12)
  })

  it('returns logged-out when auth is missing', async () => {
    const store = new UsageStore({
      ttlMs: 300_000,
      now: () => NOW,
      loadAuth: async () => ({ kind: 'logged-out' }),
      fetchBilling: async () => emptySnapshot('ok', null, { percent: 1 }),
      refreshAuth: async (current) => current,
    })
    const snapshot = await store.getStatus()
    expect(snapshot.status).toBe('logged-out')
    expect(snapshot.message).toBe('请先登录 SuperGrok')
  })
})
