export type SessionStatus = 'connecting' | 'awaiting-sms' | 'awaiting-host' | 'ready' | 'closed'

export type AssetProvenance = 'operator-managed' | 'discovered' | 'observed' | 'legacy-preserved'

export interface BastionAsset {
  name: string
  ip?: string
  index?: string
  provenance?: AssetProvenance
}

export interface InventoryMetadata {
  revision: number
  refreshGeneration: number
  committedGeneration?: number
  committedAt?: number
}

export interface InteractHost {
  alias: string
  host: string
  port: number
  user: string
  keyPath?: string
  passphrase?: string
  defaultTarget?: string
  assets?: BastionAsset[]
  incarnation?: string
  configRevision?: number
  inventory?: InventoryMetadata
  createdAt: number
  updatedAt: number
}

export interface InteractFile {
  version: 1
  hosts: InteractHost[]
}
