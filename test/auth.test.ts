import { describe, expect, it } from 'vitest'
import { pickSuperGrokEntry, refreshGrokAuth, tokenNeedsRefresh } from '../src/auth.ts'

const SUPER_KEY = 'https://auth.x.ai::client-1'

const superEntry = {
  key: 'access-token',
  refresh_token: 'refresh-token',
  expires_at: '2026-08-18T00:00:00.000Z',
  email: 'user@example.com',
  principal_type: 'user',
  oidc_issuer: 'https://auth.x.ai',
  oidc_client_id: 'client-1',
}

describe('pickSuperGrokEntry', () => {
  it('prefers the auth.x.ai SuperGrok record', () => {
    const entry = pickSuperGrokEntry({
      'https://accounts.x.ai/sign-in': { key: 'legacy', email: 'old@example.com' },
      [SUPER_KEY]: superEntry,
    })
    expect(entry?.recordKey).toBe(SUPER_KEY)
    expect(entry?.key).toBe('access-token')
    expect(entry?.email).toBe('user@example.com')
    expect(entry?.oidcClientId).toBe('client-1')
  })

  it('returns null when no usable key exists', () => {
    expect(pickSuperGrokEntry(null)).toBeNull()
    expect(pickSuperGrokEntry({ [SUPER_KEY]: { email: 'x' } })).toBeNull()
  })
})

describe('tokenNeedsRefresh', () => {
  const now = Date.parse('2026-08-17T12:00:00.000Z')
  const base = {
    recordKey: 'k',
    key: 'tok',
    refreshToken: 'ref',
    expiresAt: '2026-08-17T12:02:00.000Z',
    email: null,
    principalType: 'user',
    oidcIssuer: 'https://auth.x.ai',
    oidcClientId: 'c',
    raw: {},
  }

  it('refreshes when expiry is within the skew window', () => {
    expect(tokenNeedsRefresh({ ...base, expiresAt: '2026-08-17T12:00:30.000Z' }, now)).toBe(true)
    expect(tokenNeedsRefresh({ ...base, expiresAt: '2026-08-17T11:59:00.000Z' }, now)).toBe(true)
  })

  it('does not refresh a still-valid token', () => {
    expect(tokenNeedsRefresh({ ...base, expiresAt: '2026-08-17T13:00:00.000Z' }, now)).toBe(false)
    expect(tokenNeedsRefresh({ ...base, refreshToken: null }, now)).toBe(false)
  })
})

describe('refreshGrokAuth', () => {
  it('posts the refresh token and writes back the new key', async () => {
    const writes: Array<{ path: string; mode: number; json: unknown }> = []
    const calls: Array<{ url: string; init: RequestInit }> = []
    const entry = pickSuperGrokEntry({ [SUPER_KEY]: superEntry })
    if (entry === null) throw new Error('expected entry')

    const next = await refreshGrokAuth(entry, {
      now: () => Date.parse('2026-08-17T12:00:00.000Z'),
      authPath: '/tmp/auth.json',
      document: { [SUPER_KEY]: { ...superEntry } },
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), init: init ?? {} })
        return new Response(JSON.stringify({
          access_token: 'new-access',
          expires_in: 3600,
          refresh_token: 'new-refresh',
        }), { status: 200 })
      },
      writeJson: async (path, json, mode) => {
        writes.push({ path, json, mode })
      },
    })

    expect(next.key).toBe('new-access')
    expect(next.refreshToken).toBe('new-refresh')
    expect(next.expiresAt).toBe('2026-08-17T13:00:00.000Z')
    expect(writes[0]?.mode).toBe(0o600)
    const tokenCall = calls.find(call => call.url === 'https://auth.x.ai/oauth/token')
    expect(tokenCall).toBeDefined()
    const body = String(tokenCall?.init.body)
    expect(body).toContain('grant_type=refresh_token')
    expect(body).toContain('refresh_token=refresh-token')
  })
})
