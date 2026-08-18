import type { BastionAsset, InteractHost } from './types.ts'

export function looksLikeIpv4(value: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(value.trim())
}

export function resolveAsset(host: InteractHost, target: string): BastionAsset | undefined {
  const needle = target.trim().toLowerCase()
  if (needle === '') return undefined
  const assets = host.assets ?? []
  const exact = assets.find((asset) => {
    if (asset.ip === target.trim()) return true
    return asset.name.toLowerCase() === needle
  })
  if (exact) return exact
  const partial = assets.filter((asset) => {
    if (asset.name.toLowerCase().includes(needle)) return true
    return asset.ip !== undefined && asset.ip.includes(needle)
  })
  return partial.length === 1 ? partial[0] : undefined
}

/** Alibaba bastion skips the host menu when the SSH username is `user@targetIp`. */
export function loginUsername(user: string, target?: string, host?: InteractHost): string {
  if (user.includes('@')) return user
  if (target === undefined || target.trim() === '') return user
  const asset = host === undefined ? undefined : resolveAsset(host, target)
  const ip = asset?.ip ?? (looksLikeIpv4(target) ? target.trim() : undefined)
  if (ip === undefined) return user
  return `${user}@${ip}`
}
