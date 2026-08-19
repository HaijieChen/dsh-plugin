import { describe, expect, it } from 'vitest'
import { applyEverythingOAuthTokens, writeEverythingOAuthTokens } from '../src/everything-sync.ts'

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

describe('writeEverythingOAuthTokens', () => {
  it('serializes concurrent writes so both tokens land', async () => {
    let stored = JSON.stringify({
      version: 1,
      credentials: {
        'grok-oauth': { type: 'oauth', access: 'old-grok', refresh: 'rg', expires: 1 },
        'codex-oauth': { type: 'oauth', access: 'old-codex', refresh: 'rc', expires: 1 },
      },
      routes: {},
    })
    const io = {
      readText: async () => stored,
      writeJson: async (_path: string, json: unknown) => { stored = JSON.stringify(json) },
    }
    await Promise.all([
      writeEverythingOAuthTokens('/fake', ['grok-oauth'], { access: 'new-grok', refresh: 'rg2', expires: 99 }, io),
      writeEverythingOAuthTokens('/fake', ['codex-oauth'], { access: 'new-codex', refresh: 'rc2', expires: 88 }, io),
    ])
    const result = JSON.parse(stored) as { credentials: Record<string, unknown> }
    expect(field(result.credentials['grok-oauth'], 'access')).toBe('new-grok')
    expect(field(result.credentials['codex-oauth'], 'access')).toBe('new-codex')
  })
})

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined
}
