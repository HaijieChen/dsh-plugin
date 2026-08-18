import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import type { BastionAsset, InteractFile, InteractHost } from './types.ts'

const ALIAS_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/
const DEFAULT_PORT = 60022
const DEFAULT_PATH = '~/.dsh/dsh-ssh-interact.json'

export function expandHome(path: string): string {
  if (path.startsWith('~/')) return `${homedir()}${path.slice(1)}`
  return path
}

export function validateAlias(alias: string): string | undefined {
  if (!ALIAS_RE.test(alias)) return 'invalid alias'
  return undefined
}

export class ConfigStore {
  readonly path: string
  private readonly now: () => number

  constructor(path?: string, now?: () => number) {
    this.path = expandHome(path ?? DEFAULT_PATH)
    this.now = now ?? Date.now
  }

  list(): InteractHost[] {
    return this.read().hosts.slice()
  }

  find(alias: string): InteractHost | undefined {
    return this.read().hosts.find((entry) => entry.alias === alias)
  }

  upsert(input: {
    alias: string
    host: string
    user: string
    keyPath?: string
    port?: number
    passphrase?: string
    defaultTarget?: string
  }): InteractHost {
    const invalid = validateAlias(input.alias)
    if (invalid !== undefined) throw new Error(invalid)

    const file = this.read()
    const index = file.hosts.findIndex((entry) => entry.alias === input.alias)
    const existing = index >= 0 ? file.hosts[index] : undefined
    const ts = this.now()
    const entry: InteractHost = {
      alias: input.alias,
      host: input.host,
      port: input.port ?? DEFAULT_PORT,
      user: input.user,
      createdAt: existing?.createdAt ?? ts,
      updatedAt: ts,
    }
    const keyPath = input.keyPath !== undefined ? input.keyPath.trim() : existing?.keyPath
    if (keyPath !== undefined && keyPath !== '') entry.keyPath = keyPath
    const passphrase = input.passphrase !== undefined ? input.passphrase : existing?.passphrase
    if (passphrase !== undefined && passphrase !== '') entry.passphrase = passphrase
    const defaultTarget = input.defaultTarget !== undefined ? input.defaultTarget : existing?.defaultTarget
    if (defaultTarget !== undefined && defaultTarget !== '') entry.defaultTarget = defaultTarget
    if (existing?.assets !== undefined && existing.assets.length > 0) entry.assets = existing.assets

    if (index >= 0) file.hosts[index] = entry
    else file.hosts.push(entry)
    this.write(file)
    return entry
  }

  saveAssets(alias: string, assets: BastionAsset[]): InteractHost | undefined {
    const file = this.read()
    const entry = file.hosts.find((host) => host.alias === alias)
    if (entry === undefined) return undefined
    entry.assets = mergeAssets(entry.assets ?? [], assets)
    entry.updatedAt = this.now()
    this.write(file)
    return entry
  }

  addAsset(alias: string, asset: BastionAsset): InteractHost | undefined {
    return this.saveAssets(alias, [asset])
  }

  setDefaultTarget(alias: string, target: string): InteractHost | undefined {
    const file = this.read()
    const entry = file.hosts.find((host) => host.alias === alias)
    if (entry === undefined) return undefined
    if (target.trim() === '') delete entry.defaultTarget
    else entry.defaultTarget = target.trim()
    entry.updatedAt = this.now()
    this.write(file)
    return entry
  }

  remove(alias: string): boolean {
    const file = this.read()
    const next = file.hosts.filter((entry) => entry.alias !== alias)
    if (next.length === file.hosts.length) return false
    this.write({ version: 1, hosts: next })
    return true
  }

  describe(entry: InteractHost): {
    alias: string
    host: string
    port: number
    user: string
    keyPath: string
    keyReady: boolean
    hasPassphrase: boolean
    defaultTarget?: string
    assets?: BastionAsset[]
    createdAt: number
    updatedAt: number
  } {
    const summary = this.summarize(entry)
    return {
      ...summary,
      keyPath: entry.keyPath ?? '',
      hasPassphrase: entry.passphrase !== undefined && entry.passphrase !== '',
    }
  }

  summarize(entry: InteractHost): {
    alias: string
    host: string
    port: number
    user: string
    keyReady: boolean
    defaultTarget?: string
    assets?: BastionAsset[]
    createdAt: number
    updatedAt: number
  } {
    const summary: {
      alias: string
      host: string
      port: number
      user: string
      keyReady: boolean
      defaultTarget?: string
      assets?: BastionAsset[]
      createdAt: number
      updatedAt: number
    } = {
      alias: entry.alias,
      host: entry.host,
      port: entry.port,
      user: entry.user,
      keyReady: entry.keyPath === undefined || entry.keyPath === '' || existsSync(expandHome(entry.keyPath)),
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    }
    if (entry.defaultTarget !== undefined) summary.defaultTarget = entry.defaultTarget
    if (entry.assets !== undefined && entry.assets.length > 0) summary.assets = entry.assets
    return summary
  }

  private read(): InteractFile {
    if (!existsSync(this.path)) return { version: 1, hosts: [] }
    const parsed = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<InteractFile>
    const hosts = Array.isArray(parsed.hosts) ? parsed.hosts : []
    return { version: 1, hosts }
  }

  private write(file: InteractFile): void {
    const dir = dirname(this.path)
    const createdDir = !existsSync(dir)
    if (createdDir) mkdirSync(dir, { recursive: true, mode: 0o700 })
    const tmp = `${this.path}.tmp`
    writeFileSync(tmp, `${JSON.stringify(file, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, this.path)
    chmodSync(this.path, 0o600)
    if (createdDir) chmodSync(dir, 0o700)
  }
}

function assetKey(asset: BastionAsset): string {
  return (asset.ip ?? asset.name).trim().toLowerCase()
}

function mergeAssets(existing: BastionAsset[], incoming: BastionAsset[]): BastionAsset[] {
  const byKey = new Map<string, BastionAsset>()
  for (const asset of existing) byKey.set(assetKey(asset), asset)
  for (const asset of incoming) {
    const key = assetKey(asset)
    const prev = byKey.get(key)
    byKey.set(key, prev === undefined ? asset : { ...prev, ...asset })
  }
  return [...byKey.values()]
}
