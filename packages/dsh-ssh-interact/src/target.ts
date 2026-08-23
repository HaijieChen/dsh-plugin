import { normalizeIpv4, searchResources } from './resource-search.ts'
import type { BastionAsset, InteractHost } from './types.ts'

export function looksLikeIpv4(value: string): boolean {
  return normalizeIpv4(value) !== undefined
}

export function resolveAsset(host: InteractHost, target: string): BastionAsset | undefined {
  const result = searchResources(host.assets ?? [], target, {
    key: (asset) => `${asset.ip ?? ''}\u0000${asset.name}\u0000${asset.index ?? ''}`,
  })
  return result.state === 'unique' ? result.matches[0]?.candidate : undefined
}

/** Alibaba bastion skips the host menu when the SSH username is `user@targetIp`. */
export function authorizedLoginUsername(
  user: string,
  target: string | undefined,
  host: InteractHost,
  freshness: 'fresh' | 'stale' | 'unknown',
): string {
  if (user.includes('@') || target === undefined || freshness !== 'fresh') return user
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

export function loginUsername(user: string, target?: string, host?: InteractHost): string {
  if (user.includes('@')) return user
  if (target === undefined || target.trim() === '') return user
  const asset = host === undefined ? undefined : resolveAsset(host, target)
  const ip = normalizeIpv4(asset?.ip ?? '') ?? normalizeIpv4(target)
  if (ip === undefined) return user
  return `${user}@${ip}`
}
