import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { normalizeIpv4 } from './resource-search.ts'
import type {
  AssetProvenance,
  BastionAsset,
  InteractFile,
  InteractHost,
  InventoryMetadata,
} from './types.ts'

const ALIAS_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/
const DEFAULT_PORT = 60022
const DEFAULT_PATH = '~/.dsh/dsh-ssh-interact.json'
export const DEFAULT_INVENTORY_TTL_MS = 24 * 60 * 60_000
export const MAX_INVENTORY_TTL_MS = 365 * 24 * 60 * 60_000
const PROVENANCE = new Set<AssetProvenance>([
  'operator-managed',
  'discovered',
  'observed',
  'legacy-preserved',
])

export interface InventoryRefreshToken {
  alias: string
  incarnation: string
  configRevision: number
  generation: number
}

export type InventoryCommitFailure =
  | 'incomplete'
  | 'empty'
  | 'alias-not-found'
  | 'alias-recreated'
  | 'config-changed'
  | 'generation-missing'
  | 'stale-generation'

export type InventoryCommitResult =
  | { ok: true; revision: number; generation: number; committedAt: number }
  | { ok: false; reason: InventoryCommitFailure }

export interface InventoryStatus {
  freshness: 'fresh' | 'stale' | 'unknown'
  revision?: number
  generation?: number
  committedAt?: number
}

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
  private readonly renameFile: (from: string, to: string) => void
  private writeCounter = 0

  constructor(
    path?: string,
    now?: () => number,
    io?: { rename?: (from: string, to: string) => void },
  ) {
    this.path = expandHome(path ?? DEFAULT_PATH)
    this.now = now ?? Date.now
    this.renameFile = io?.rename ?? renameSync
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
    if (input.user.includes('@')) throw new Error('SSH user must not contain @')

    const file = this.read()
    const index = file.hosts.findIndex((entry) => entry.alias === input.alias)
    const existing = index >= 0 ? file.hosts[index] : undefined
    const port = input.port ?? DEFAULT_PORT
    const connectionChanged = existing !== undefined
      && (existing.host !== input.host || existing.port !== port || existing.user !== input.user)
    const ts = this.now()
    const entry: InteractHost = {
      alias: input.alias,
      host: input.host,
      port,
      user: input.user,
      incarnation: existing?.incarnation ?? randomUUID(),
      configRevision: existing === undefined ? 1 : (existing.configRevision ?? 1) + 1,
      createdAt: existing?.createdAt ?? ts,
      updatedAt: ts,
    }
    const keyPath = input.keyPath !== undefined ? input.keyPath.trim() : existing?.keyPath
    if (keyPath !== undefined && keyPath !== '') entry.keyPath = keyPath
    const passphrase = input.passphrase !== undefined ? input.passphrase : existing?.passphrase
    if (passphrase !== undefined && passphrase !== '') entry.passphrase = passphrase
    const defaultTarget = input.defaultTarget !== undefined ? input.defaultTarget : existing?.defaultTarget
    if (defaultTarget !== undefined && defaultTarget !== '') entry.defaultTarget = defaultTarget
    const retainedAssets = connectionChanged
      ? existing?.assets?.filter((asset) => asset.provenance === 'operator-managed' || asset.provenance === 'legacy-preserved')
      : existing?.assets
    if (retainedAssets !== undefined && retainedAssets.length > 0) entry.assets = retainedAssets
    if (!connectionChanged && existing?.inventory !== undefined) entry.inventory = existing.inventory

    if (index >= 0) file.hosts[index] = entry
    else file.hosts.push(entry)
    this.write(file)
    return entry
  }

  saveAssets(alias: string, assets: BastionAsset[]): InteractHost | undefined {
    const file = this.read()
    const entry = file.hosts.find((host) => host.alias === alias)
    if (entry === undefined) return undefined
    const observed = assets.map((asset) => withProvenance(asset, asset.provenance ?? 'observed'))
    entry.assets = mergeAssets(entry.assets ?? [], observed)
    entry.updatedAt = this.now()
    this.write(file)
    return entry
  }

  addAsset(alias: string, asset: BastionAsset): InteractHost | undefined {
    const file = this.read()
    const entry = file.hosts.find((host) => host.alias === alias)
    if (entry === undefined) return undefined
    entry.assets = mergeAssets(entry.assets ?? [], [withProvenance(asset, 'operator-managed')])
    entry.updatedAt = this.now()
    this.write(file)
    return entry
  }

  beginInventoryRefresh(alias: string): InventoryRefreshToken | undefined {
    const file = this.read()
    const entry = file.hosts.find((host) => host.alias === alias)
    if (entry === undefined || entry.incarnation === undefined || entry.configRevision === undefined) return undefined
    const current = normalizeInventory(entry.inventory) ?? { revision: 0, refreshGeneration: 0 }
    const generation = current.refreshGeneration + 1
    entry.inventory = { ...current, refreshGeneration: generation }
    this.write(file)
    return {
      alias,
      incarnation: entry.incarnation,
      configRevision: entry.configRevision,
      generation,
    }
  }

  commitInventory(
    token: InventoryRefreshToken,
    assets: BastionAsset[],
    options: { complete: boolean },
  ): InventoryCommitResult {
    if (!options.complete) return { ok: false, reason: 'incomplete' }
    const discovered = assets
      .map((asset) => {
        const normalized = withProvenance(asset, 'discovered')
        delete normalized.index
        return normalized
      })
      .filter((asset) => asset.name !== '')
    if (discovered.length === 0) return { ok: false, reason: 'empty' }

    const file = this.read()
    const entry = file.hosts.find((host) => host.alias === token.alias)
    if (entry === undefined) return { ok: false, reason: 'alias-not-found' }
    if (entry.incarnation !== token.incarnation) return { ok: false, reason: 'alias-recreated' }
    if (entry.configRevision !== token.configRevision) return { ok: false, reason: 'config-changed' }
    const inventory = normalizeInventory(entry.inventory)
    if (inventory === undefined || inventory.refreshGeneration < token.generation) {
      return { ok: false, reason: 'generation-missing' }
    }
    if ((inventory.committedGeneration ?? 0) >= token.generation) {
      return { ok: false, reason: 'stale-generation' }
    }

    const preserved = (entry.assets ?? []).filter((asset) => (
      asset.provenance === 'operator-managed' || asset.provenance === 'legacy-preserved'
    ))
    entry.assets = mergeAuthoritative(preserved, discovered)
    const committedAt = this.now()
    const revision = inventory.revision + 1
    entry.inventory = {
      revision,
      refreshGeneration: inventory.refreshGeneration,
      committedGeneration: token.generation,
      committedAt,
    }
    entry.updatedAt = committedAt
    this.write(file)
    return { ok: true, revision, generation: token.generation, committedAt }
  }

  inventorySnapshot(alias: string, ttlMs: number): {
    host?: InteractHost
    status: InventoryStatus
  } {
    const host = this.read().hosts.find((entry) => entry.alias === alias)
    const status = evaluateInventoryStatus(host?.inventory, this.now(), ttlMs)
    return host === undefined ? { status } : { host, status }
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

  describe(entry: InteractHost): ReturnType<ConfigStore['summarize']> & {
    keyPath: string
    hasPassphrase: boolean
  } {
    return {
      ...this.summarize(entry),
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
    inventory?: InventoryMetadata
    createdAt: number
    updatedAt: number
  } {
    const summary: ReturnType<ConfigStore['summarize']> = {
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
    const inventory = normalizeInventory(entry.inventory)
    if (inventory !== undefined) summary.inventory = inventory
    return summary
  }

  private read(): InteractFile {
    if (!existsSync(this.path)) return { version: 1, hosts: [] }
    const parsed = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<InteractFile>
    const hosts = Array.isArray(parsed.hosts)
      ? parsed.hosts.map((entry) => normalizeHost(entry))
      : []
    return { version: 1, hosts }
  }

  private write(file: InteractFile): void {
    const dir = dirname(this.path)
    const createdDir = !existsSync(dir)
    if (createdDir) {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      chmodSync(dir, 0o700)
    }
    this.ensureLegacyBackup()
    const tmp = `${this.path}.${process.pid}.${this.writeCounter++}.${randomUUID()}.tmp`
    try {
      writeFileSync(tmp, `${JSON.stringify(file, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      this.renameFile(tmp, this.path)
    } finally {
      if (existsSync(tmp)) unlinkSync(tmp)
    }
  }

  private ensureLegacyBackup(): void {
    if (!existsSync(this.path)) return
    const raw = readFileSync(this.path, 'utf8')
    const parsed = JSON.parse(raw) as Partial<InteractFile>
    if (!requiresMigration(parsed)) return

    const backup = `${this.path}.pre-migration-v1.bak`
    if (existsSync(backup)) {
      validateLegacyBackup(backup)
      return
    }
    const tmp = `${backup}.${process.pid}.${this.writeCounter++}.${randomUUID()}.tmp`
    try {
      writeFileSync(tmp, raw, { encoding: 'utf8', mode: 0o600 })
      chmodSync(tmp, 0o600)
      linkSync(tmp, backup)
      validateLegacyBackup(backup)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
        validateLegacyBackup(backup)
        return
      }
      throw error
    } finally {
      if (existsSync(tmp)) unlinkSync(tmp)
    }
  }
}

function validateLegacyBackup(path: string): void {
  if (!lstatSync(path).isFile()) throw new Error(`migration backup is not a file: ${path}`)
  let parsed: Partial<InteractFile>
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<InteractFile>
  } catch {
    throw new Error(`migration backup is invalid JSON: ${path}`)
  }
  if (!requiresMigration(parsed)) throw new Error(`migration backup is not legacy data: ${path}`)
  chmodSync(path, 0o600)
}

function requiresMigration(file: Partial<InteractFile>): boolean {
  if (!Array.isArray(file.hosts)) return false
  return file.hosts.some((host) => {
    if (typeof host.incarnation !== 'string' || host.incarnation === '') return true
    if (!isPositiveInteger(host.configRevision)) return true
    return Array.isArray(host.assets)
      && host.assets.some((asset) => !PROVENANCE.has(asset.provenance as AssetProvenance))
  })
}

function normalizeHost(entry: InteractHost): InteractHost {
  const normalized: InteractHost = {
    ...entry,
    incarnation: typeof entry.incarnation === 'string' && entry.incarnation !== ''
      ? entry.incarnation
      : `legacy:${entry.alias}:${entry.createdAt}`,
    configRevision: isPositiveInteger(entry.configRevision) ? entry.configRevision : 1,
  }
  if (Array.isArray(entry.assets)) normalized.assets = entry.assets.map((asset) => normalizeAsset(asset))
  const inventory = normalizeInventory(entry.inventory)
  if (inventory === undefined) delete normalized.inventory
  else normalized.inventory = inventory
  return normalized
}

function normalizeAsset(asset: BastionAsset): BastionAsset {
  const normalized: BastionAsset = { name: asset.name.trim() }
  const ip = asset.ip?.trim()
  if (ip !== undefined && ip !== '') normalized.ip = ip
  const index = asset.index?.trim()
  if (index !== undefined && index !== '') normalized.index = index
  normalized.provenance = PROVENANCE.has(asset.provenance as AssetProvenance)
    ? asset.provenance
    : 'legacy-preserved'
  return normalized
}

function withProvenance(asset: BastionAsset, provenance: AssetProvenance): BastionAsset {
  return { ...normalizeAsset(asset), provenance }
}

function normalizeInventory(value: unknown): InventoryMetadata | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const candidate = value as Partial<InventoryMetadata>
  if (!isNonNegativeInteger(candidate.revision) || !isNonNegativeInteger(candidate.refreshGeneration)) return undefined
  const committedGeneration = candidate.committedGeneration
  const committedAt = candidate.committedAt
  if (committedGeneration === undefined && committedAt === undefined) {
    return { revision: candidate.revision, refreshGeneration: candidate.refreshGeneration }
  }
  if (
    !isPositiveInteger(committedGeneration)
    || committedGeneration > candidate.refreshGeneration
    || candidate.revision < 1
    || typeof committedAt !== 'number'
    || !Number.isFinite(committedAt)
    || committedAt < 0
  ) return undefined
  return {
    revision: candidate.revision,
    refreshGeneration: candidate.refreshGeneration,
    committedGeneration,
    committedAt,
  }
}

function evaluateInventoryStatus(
  value: InventoryMetadata | undefined,
  now: number,
  ttlMs: number,
): InventoryStatus {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0 || ttlMs > MAX_INVENTORY_TTL_MS || !Number.isFinite(now)) {
    return { freshness: 'unknown' }
  }
  const inventory = normalizeInventory(value)
  if (
    inventory?.committedAt === undefined
    || inventory.committedGeneration === undefined
    || inventory.revision < 1
  ) return { freshness: 'unknown' }
  const age = now - inventory.committedAt
  return {
    freshness: age < 0 ? 'unknown' : age < ttlMs ? 'fresh' : 'stale',
    revision: inventory.revision,
    generation: inventory.committedGeneration,
    committedAt: inventory.committedAt,
  }
}

function mergeAssets(existing: BastionAsset[], incoming: BastionAsset[]): BastionAsset[] {
  const byKey = new Map<string, BastionAsset>()
  for (const asset of existing) byKey.set(assetKey(asset), normalizeAsset(asset))
  for (const asset of incoming) {
    const normalized = normalizeAsset(asset)
    const key = assetKey(normalized)
    const previous = byKey.get(key)
    if (previous === undefined) {
      byKey.set(key, normalized)
      continue
    }
    const provenance = preserveProvenance(previous.provenance, normalized.provenance)
    byKey.set(key, { ...previous, ...normalized, provenance })
  }
  return [...byKey.values()]
}

interface MatchBucket {
  count: number
  onlyIndex: number
}

function addMatch(map: Map<string, MatchBucket>, key: string, index: number): void {
  const bucket = map.get(key)
  if (bucket === undefined) map.set(key, { count: 1, onlyIndex: index })
  else bucket.count++
}

function mergeAuthoritative(preserved: BastionAsset[], discovered: BastionAsset[]): BastionAsset[] {
  const result = preserved.map((asset) => normalizeAsset(asset))
  const incoming = mergeAssets([], discovered)
  const byIp = new Map<string, MatchBucket>()
  const byName = new Map<string, MatchBucket>()
  const byNameWithoutIp = new Map<string, MatchBucket>()
  const consumed = new Set<number>()

  for (const [index, asset] of incoming.entries()) {
    const name = asset.name.trim().toLowerCase()
    const ip = asset.ip === undefined ? undefined : normalizeIpv4(asset.ip)
    addMatch(byName, name, index)
    if (ip === undefined) addMatch(byNameWithoutIp, name, index)
    else addMatch(byIp, ip, index)
  }

  for (const [preservedIndex, asset] of result.entries()) {
    const ip = asset.ip === undefined ? undefined : normalizeIpv4(asset.ip)
    const name = asset.name.trim().toLowerCase()
    const ipMatches = ip === undefined ? undefined : byIp.get(ip)
    const nameMatches = ip === undefined ? byName.get(name) : byNameWithoutIp.get(name)
    const matchCount = (ipMatches?.count ?? 0) + (nameMatches?.count ?? 0)
    if (matchCount !== 1) continue
    const matchIndex = (ipMatches ?? nameMatches)!.onlyIndex
    const match = incoming[matchIndex]!
    if (asset.provenance === 'legacy-preserved') {
      result[preservedIndex] = { ...match, provenance: 'discovered' }
    } else if (asset.ip === undefined && match.ip !== undefined) {
      result[preservedIndex] = { ...asset, ip: match.ip }
    }
    consumed.add(matchIndex)
  }

  for (const [index, asset] of incoming.entries()) {
    if (!consumed.has(index)) result.push(asset)
  }
  return result
}

function assetKey(asset: BastionAsset): string {
  const ip = asset.ip === undefined ? undefined : normalizeIpv4(asset.ip)
  return ip === undefined
    ? `name:${asset.name.trim().toLowerCase()}`
    : `ip:${ip}`
}

function preserveProvenance(
  previous: AssetProvenance | undefined,
  incoming: AssetProvenance | undefined,
): AssetProvenance {
  const left = previous ?? 'legacy-preserved'
  const right = incoming ?? 'legacy-preserved'
  return provenanceRank(left) >= provenanceRank(right) ? left : right
}

function provenanceRank(provenance: AssetProvenance): number {
  switch (provenance) {
    case 'operator-managed': return 4
    case 'legacy-preserved': return 3
    case 'discovered': return 2
    case 'observed': return 1
  }
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
