export type ItemType = 'sql' | 'env' | 'other'
export type ItemStatus = 'open' | 'archived'
export type EnvAction = 'set' | 'unset'

export interface Environment {
  id: string
  name: string
  createdAt: string
}

export interface ReleaseItem {
  id: string
  envId: string
  type: ItemType
  title: string
  status: ItemStatus
  createdAt: string
  updatedAt: string
  archivedAt?: string
  note?: string
  sql?: { statement: string; database?: string }
  env?: { key: string; value?: string; action: EnvAction }
  other?: { detail?: string }
}

export interface ReleaseFile {
  version: 1
  environments: Environment[]
  items: ReleaseItem[]
}

export type ModelResult<T> = { ok: true; value: T } | { ok: false; error: string }
