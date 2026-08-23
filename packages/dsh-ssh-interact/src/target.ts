import { normalizeIpv4, searchResources } from './resource-search.ts'
import type { InventoryStatus } from './store.ts'
import type { InteractHost } from './types.ts'

/** Alibaba bastion skips the host menu when the SSH username is `user@targetIp`. */
export function authorizedLoginUsername(
  user: string,
  target: string | undefined,
  host: InteractHost,
  freshness: InventoryStatus['freshness'],
): string {
  if (user.includes('@')) throw new Error('SSH user must not contain @')
  if (target === undefined || freshness !== 'fresh') return user
  const result = searchResources(host.assets ?? [], target, {
    key: (asset) => `${asset.ip ?? ''}\u0000${asset.name}\u0000${asset.index ?? ''}`,
  })
  if (result.state !== 'unique') return user
  const match = result.matches[0]
  if (match === undefined || (match.reason !== 'exact-ip' && match.reason !== 'exact-name')) return user
  if (match.candidate.provenance !== 'discovered') return user
  const ip = normalizeIpv4(match.candidate.ip ?? '')
  return ip === undefined ? user : `${user}@${ip}`
}
