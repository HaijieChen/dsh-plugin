import { describe, expect, it } from 'vitest'
import { applyEverythingOAuthTokens } from '../src/everything-sync.ts'

describe('applyEverythingOAuthTokens', () => {
  it('updates existing oauth credentials and leaves other keys alone', () => {
    const next = applyEverythingOAuthTokens({
      version: 1,
      credentials: {
        'codex-oauth': { type: 'oauth', access: 'old', refresh: 'old-r', expires: 1 },
        'openai-codex': { type: 'oauth', access: 'old2', refresh: 'old-r2', expires: 1 },
        'claude-oauth': { type: 'oauth', access: 'keep', refresh: 'keep-r', expires: 9 },
      },
      routes: { 'codex-oauth': { route: 'codex-oauth' } },
    }, ['codex-oauth', 'openai-codex'], {
      access: 'new-access',
      refresh: 'new-refresh',
      expires: 1_800_000_000_000,
    })

    expect(next.credentials['codex-oauth']).toEqual({
      type: 'oauth',
      access: 'new-access',
      refresh: 'new-refresh',
      expires: 1_800_000_000_000,
    })
    expect(field(next.credentials['openai-codex'], 'access')).toBe('new-access')
    expect(field(next.credentials['claude-oauth'], 'access')).toBe('keep')
    expect(next.routes['codex-oauth']).toEqual({ route: 'codex-oauth' })
  })

  it('does not invent credentials that were never imported', () => {
    const next = applyEverythingOAuthTokens({
      version: 1,
      credentials: {},
      routes: {},
    }, ['grok-oauth'], {
      access: 'x',
      refresh: 'y',
      expires: 2,
    })
    expect(next.credentials['grok-oauth']).toBeUndefined()
  })
})

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined
}
