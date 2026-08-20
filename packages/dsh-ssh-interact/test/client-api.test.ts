import { afterEach, describe, expect, it, vi } from 'vitest'
import { liveAnswer, liveStatus } from '../src/client/api.ts'

describe('client live API ownership', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('encodes the Slot session id into status and answer requests', async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ status: 'idle' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetch)

    await liveStatus('owner/a')
    await liveAnswer('owner/b', '654321')

    expect(fetch.mock.calls[0]?.[0]).toBe('/plugins/dsh-ssh-interact/live?owner=owner%2Fa')
    expect(fetch.mock.calls[1]?.[0]).toBe('/plugins/dsh-ssh-interact/live/answer?owner=owner%2Fb')
  })
})
