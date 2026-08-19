import { describe, expect, it } from 'vitest'
import { everythingOAuthExpired, overlayModelAuth } from '../src/model-auth.ts'
import { emptySnapshot } from '../src/parse.ts'

const NOW = Date.parse('2026-08-18T12:00:00.000Z')

describe('everythingOAuthExpired', () => {
  it('is true when the model oauth credential is past expires', () => {
    expect(everythingOAuthExpired({
      credentials: {
        'codex-oauth': { type: 'oauth', access: 'x', refresh: 'y', expires: NOW - 1000 },
      },
    }, ['codex-oauth', 'openai-codex'], NOW)).toBe(true)
  })

  it('treats 10-digit unix seconds as expired', () => {
    expect(everythingOAuthExpired({
      credentials: {
        'openai-codex': { type: 'oauth', access: 'x', refresh: 'y', expires: Math.floor(NOW / 1000) - 10 },
      },
    }, ['openai-codex'], NOW)).toBe(true)
  })

  it('is false when the token is still valid or missing', () => {
    expect(everythingOAuthExpired({
      credentials: {
        'codex-oauth': { type: 'oauth', access: 'x', refresh: 'y', expires: NOW + 60_000 },
      },
    }, ['codex-oauth'], NOW)).toBe(false)
    expect(everythingOAuthExpired({ credentials: {} }, ['codex-oauth'], NOW)).toBe(false)
  })
})

describe('overlayModelAuth', () => {
  it('marks an otherwise-ok snapshot expired when the model token is stale', () => {
    const snapshot = emptySnapshot('ok', null, { percent: 12 })
    const next = overlayModelAuth(snapshot, true, '模型登录已过期，请重新登录')
    expect(next.status).toBe('expired')
    expect(next.message).toBe('模型登录已过期，请重新登录')
    expect(next.percent).toBe(12)
  })

  it('leaves logged-out snapshots alone', () => {
    const snapshot = emptySnapshot('logged-out', '请先登录 Codex')
    expect(overlayModelAuth(snapshot, true, '模型登录已过期，请重新登录').status).toBe('logged-out')
  })
})
