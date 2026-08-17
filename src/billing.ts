import { emptySnapshot, parseBilling } from './parse.ts'
import type { UsageSnapshot } from './types.ts'

export const BILLING_URL = 'https://cli-chat-proxy.grok.com/v1/billing?format=credits'
export const SETTINGS_URL = 'https://cli-chat-proxy.grok.com/v1/settings'

export interface FetchBillingDeps {
  nowIso: string
  fetchImpl: typeof fetch
}

export async function fetchBilling(token: string, deps: FetchBillingDeps): Promise<UsageSnapshot> {
  let response: Response
  try {
    response = await deps.fetchImpl(BILLING_URL, {
      headers: {
        authorization: `Bearer ${token}`,
        'x-xai-token-auth': 'xai-grok-cli',
        accept: 'application/json',
      },
    })
  } catch {
    return emptySnapshot('unavailable', 'billing 请求失败，请检查网络', { fetchedAt: deps.nowIso })
  }
  if (response.status === 401 || response.status === 403) {
    return emptySnapshot('expired', `billing 鉴权失败（HTTP ${response.status}）`, { fetchedAt: deps.nowIso })
  }
  if (!response.ok) {
    return emptySnapshot('unavailable', `billing 请求失败（HTTP ${response.status}）`, { fetchedAt: deps.nowIso })
  }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    return emptySnapshot('unavailable', 'billing 响应已变化', { fetchedAt: deps.nowIso })
  }
  const snapshot = parseBilling(body, deps.nowIso)
  if (snapshot.status !== 'ok') return snapshot
  const tier = await fetchTier(token, deps.fetchImpl)
  return tier === null ? snapshot : { ...snapshot, tier }
}

async function fetchTier(token: string, fetchImpl: typeof fetch): Promise<string | null> {
  try {
    const response = await fetchImpl(SETTINGS_URL, {
      headers: {
        authorization: `Bearer ${token}`,
        'x-xai-token-auth': 'xai-grok-cli',
        accept: 'application/json',
      },
    })
    if (!response.ok) return null
    const payload = await response.json() as unknown
    if (typeof payload !== 'object' || payload === null) return null
    const tier = (payload as { subscription_tier_display?: unknown }).subscription_tier_display
    return typeof tier === 'string' && tier.length > 0 ? tier : null
  } catch {
    return null
  }
}
