import { emptySnapshot, parseUsage } from './parse.ts'
import type { UsageSnapshot } from './types.ts'

export const USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage'

export interface FetchUsageDeps {
  nowIso: string
  fetchImpl: typeof fetch
  accountId?: string | null
}

export async function fetchUsage(token: string, deps: FetchUsageDeps): Promise<UsageSnapshot> {
  let response: Response
  try {
    response = await deps.fetchImpl(USAGE_URL, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        ...(deps.accountId ? { 'chatgpt-account-id': deps.accountId } : {}),
      },
    })
  } catch {
    return emptySnapshot('unavailable', '用量请求失败，请检查网络', { fetchedAt: deps.nowIso })
  }
  if (response.status === 401 || response.status === 403) {
    return emptySnapshot('expired', `用量鉴权失败（HTTP ${response.status}）`, { fetchedAt: deps.nowIso })
  }
  if (!response.ok) {
    return emptySnapshot('unavailable', `用量请求失败（HTTP ${response.status}）`, { fetchedAt: deps.nowIso })
  }
  try {
    return parseUsage(await response.json(), deps.nowIso)
  } catch {
    return emptySnapshot('unavailable', '用量响应已变化', { fetchedAt: deps.nowIso })
  }
}
