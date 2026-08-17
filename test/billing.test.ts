import { describe, expect, it } from 'vitest'
import { fetchBilling } from '../src/billing.ts'

const NOW = '2026-08-17T12:00:00.000Z'

describe('fetchBilling', () => {
  it('sends the CLI billing headers and parses the body', async () => {
    const seen: Array<{ url: string; headers: Record<string, string> }> = []
    const snapshot = await fetchBilling('tok-1', {
      nowIso: NOW,
      fetchImpl: async (url, init) => {
        const headers = new Headers(init?.headers)
        seen.push({
          url: String(url),
          headers: {
            authorization: headers.get('authorization') ?? '',
            auth: headers.get('x-xai-token-auth') ?? '',
            accept: headers.get('accept') ?? '',
          },
        })
        if (String(url).endsWith('/settings')) {
          return new Response(JSON.stringify({ subscription_tier_display: 'SuperGrok Heavy' }), { status: 200 })
        }
        return new Response(JSON.stringify({
          config: {
            creditUsagePercent: 12,
            used: { val: 12 },
            monthlyLimit: { val: 100 },
            billingPeriodEnd: '2026-09-01T00:00:00Z',
          },
        }), { status: 200 })
      },
    })
    expect(seen[0]?.url).toBe('https://cli-chat-proxy.grok.com/v1/billing?format=credits')
    expect(seen[0]?.headers).toEqual(expect.objectContaining({
      authorization: 'Bearer tok-1',
      auth: 'xai-grok-cli',
    }))
    expect(snapshot.tier).toBe('SuperGrok Heavy')
    expect(snapshot.status).toBe('ok')
    expect(snapshot.percent).toBe(12)
  })

  it('surfaces http failures as unavailable', async () => {
    const snapshot = await fetchBilling('tok-1', {
      nowIso: NOW,
      fetchImpl: async () => new Response('nope', { status: 500 }),
    })
    expect(snapshot.status).toBe('unavailable')
    expect(snapshot.message).toBe('billing 请求失败（HTTP 500）')
  })
})
