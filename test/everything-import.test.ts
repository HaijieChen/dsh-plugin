import { describe, expect, it } from 'vitest'
import { importEverythingOAuth } from '../src/everything-import.ts'

describe('importEverythingOAuth', () => {
  it('posts the live source id to everything-oauth', async () => {
    const calls: Array<{ url: string; body: string }> = []
    const ok = await importEverythingOAuth('live:codex-auth', {
      origin: 'http://127.0.0.1:3080',
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), body: String(init?.body) })
        return new Response('{}', { status: 200 })
      },
    })
    expect(ok).toBe(true)
    expect(calls[0]?.url).toBe('http://127.0.0.1:3080/plugins/dsh-everything-oauth/auth/import')
    expect(calls[0]?.body).toBe(JSON.stringify({ ids: ['live:codex-auth'] }))
  })

  it('returns false when import fails', async () => {
    const ok = await importEverythingOAuth('live:codex-auth', {
      origin: 'http://127.0.0.1:3080',
      fetchImpl: async () => new Response('nope', { status: 500 }),
    })
    expect(ok).toBe(false)
  })
})
