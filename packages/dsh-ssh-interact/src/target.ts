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
export function loginUsername(user: string, target?: string, host?: InteractHost): string {
  if (user.includes('@')) return user
  if (target === undefined || target.trim() === '') return user
  const asset = host === undefined ? undefined : resolveAsset(host, target)
  const ip = normalizeIpv4(asset?.ip ?? '') ?? normalizeIpv4(target)
  if (ip === undefined) return user
  return `${user}@${ip}`
}
