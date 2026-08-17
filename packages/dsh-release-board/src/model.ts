import type {
  EnvAction,
  Environment,
  ItemStatus,
  ItemType,
  ModelResult,
  ReleaseFile,
  ReleaseItem,
} from './types.ts'

export type {
  EnvAction,
  Environment,
  ItemStatus,
  ItemType,
  ModelResult,
  ReleaseFile,
  ReleaseItem,
} from './types.ts'

const PARSE_ERROR = '发布单文件损坏或版本不支持，请先备份再处理'

export const EMPTY_FILE: ReleaseFile = {
  version: 1,
  environments: [],
  items: [],
}

function ok<T>(value: T): ModelResult<T> {
  return { ok: true, value }
}

function err<T>(error: string): ModelResult<T> {
  return { ok: false, error }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function trimName(value: string): string {
  return value.trim()
}

function copyFile(file: ReleaseFile, patch: Partial<Pick<ReleaseFile, 'environments' | 'items'>>): ReleaseFile {
  return {
    version: 1,
    environments: patch.environments ?? file.environments.slice(),
    items: patch.items ?? file.items.slice(),
  }
}

function hasEnvName(file: ReleaseFile, name: string, exceptId?: string): boolean {
  return file.environments.some((env) => env.name === name && env.id !== exceptId)
}

function findEnvironment(file: ReleaseFile, id: string): Environment | undefined {
  return file.environments.find((env) => env.id === id)
}

function findItem(file: ReleaseFile, id: string): ReleaseItem | undefined {
  return file.items.find((item) => item.id === id)
}

function replaceItem(file: ReleaseFile, next: ReleaseItem): ReleaseFile {
  return copyFile(file, {
    items: file.items.map((item) => item.id === next.id ? next : item),
  })
}

export function parseReleaseFile(raw: unknown): ModelResult<ReleaseFile> {
  if (!isRecord(raw)) return err(PARSE_ERROR)
  if (raw.version !== 1) return err(PARSE_ERROR)
  if (!Array.isArray(raw.environments) || !Array.isArray(raw.items)) return err(PARSE_ERROR)

  const environments: Environment[] = []
  for (const entry of raw.environments) {
    const env = parseEnvironment(entry)
    if (!env) return err(PARSE_ERROR)
    environments.push(env)
  }

  const items: ReleaseItem[] = []
  for (const entry of raw.items) {
    const item = parseItem(entry)
    if (!item) return err(PARSE_ERROR)
    items.push(item)
  }

  return ok({ version: 1, environments, items })
}

function parseEnvironment(raw: unknown): Environment | undefined {
  if (!isRecord(raw)) return undefined
  if (!isString(raw.id) || !isString(raw.name) || !isString(raw.createdAt)) return undefined
  return { id: raw.id, name: raw.name, createdAt: raw.createdAt }
}

function parseItem(raw: unknown): ReleaseItem | undefined {
  if (!isRecord(raw)) return undefined
  if (!isString(raw.id) || !isString(raw.envId) || !isString(raw.title)) return undefined
  if (!isString(raw.createdAt) || !isString(raw.updatedAt)) return undefined
  if (raw.type !== 'sql' && raw.type !== 'env' && raw.type !== 'other') return undefined
  if (raw.status !== 'open' && raw.status !== 'archived') return undefined

  const item: ReleaseItem = {
    id: raw.id,
    envId: raw.envId,
    type: raw.type,
    title: raw.title,
    status: raw.status,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  }

  if (raw.archivedAt !== undefined) {
    if (!isString(raw.archivedAt)) return undefined
    item.archivedAt = raw.archivedAt
  }
  if (raw.note !== undefined) {
    if (!isString(raw.note)) return undefined
    item.note = raw.note
  }
  if (raw.sql !== undefined) {
    const sql = parseSql(raw.sql)
    if (!sql) return undefined
    item.sql = sql
  }
  if (raw.env !== undefined) {
    const env = parseEnvPayload(raw.env)
    if (!env) return undefined
    item.env = env
  }
  if (raw.other !== undefined) {
    const other = parseOther(raw.other)
    if (!other) return undefined
    item.other = other
  }

  return item
}

function parseSql(raw: unknown): { statement: string; database?: string } | undefined {
  if (!isRecord(raw) || !isString(raw.statement)) return undefined
  const sql: { statement: string; database?: string } = { statement: raw.statement }
  if (raw.database !== undefined) {
    if (!isString(raw.database)) return undefined
    sql.database = raw.database
  }
  return sql
}

function isEnvAction(value: unknown): value is EnvAction {
  return value === 'set' || value === 'unset'
}

function parseEnvPayload(raw: unknown): { key: string; value?: string; action: EnvAction } | undefined {
  if (!isRecord(raw) || !isString(raw.key)) return undefined
  if (!isEnvAction(raw.action)) return undefined
  const env: { key: string; value?: string; action: EnvAction } = { key: raw.key, action: raw.action }
  if (raw.value !== undefined) {
    if (!isString(raw.value)) return undefined
    env.value = raw.value
  }
  return env
}

function parseOther(raw: unknown): { detail?: string } | undefined {
  if (!isRecord(raw)) return undefined
  const other: { detail?: string } = {}
  if (raw.detail !== undefined) {
    if (!isString(raw.detail)) return undefined
    other.detail = raw.detail
  }
  return other
}

export function createEnvironment(
  file: ReleaseFile,
  input: { id: string; name: string; now: string },
): ModelResult<ReleaseFile> {
  const name = trimName(input.name)
  if (!name) return err('名称不能为空')
  if (hasEnvName(file, name)) return err('环境名称已存在')
  return ok(copyFile(file, {
    environments: [...file.environments, { id: input.id, name, createdAt: input.now }],
  }))
}

export function renameEnvironment(
  file: ReleaseFile,
  input: { id: string; name: string },
): ModelResult<ReleaseFile> {
  const current = findEnvironment(file, input.id)
  if (!current) return err('环境不存在')
  const name = trimName(input.name)
  if (!name) return err('名称不能为空')
  if (hasEnvName(file, name, input.id)) return err('环境名称已存在')
  return ok(copyFile(file, {
    environments: file.environments.map((env) => env.id === input.id ? { ...env, name } : env),
  }))
}

export function deleteEnvironment(
  file: ReleaseFile,
  input: { id: string },
): ModelResult<ReleaseFile> {
  if (!findEnvironment(file, input.id)) return err('环境不存在')
  if (file.items.some((item) => item.envId === input.id && item.status === 'open')) {
    return err('还有未完成事项，不能删除环境')
  }
  return ok({
    version: 1,
    environments: file.environments.filter((env) => env.id !== input.id),
    items: file.items.filter((item) => item.envId !== input.id),
  })
}

export function addItem(file: ReleaseFile, input: {
  id: string
  now: string
  envId: string
  type: ItemType
  title: string
  sql?: { statement: string; database?: string }
  env?: { key: string; value?: string; action: EnvAction }
  other?: { detail?: string }
  note?: string
}): ModelResult<ReleaseFile> {
  if (!findEnvironment(file, input.envId)) return err('环境不存在')
  const title = trimName(input.title)
  if (!title) return err('标题不能为空')

  const item: ReleaseItem = {
    id: input.id,
    envId: input.envId,
    type: input.type,
    title,
    status: 'open',
    createdAt: input.now,
    updatedAt: input.now,
  }
  if (input.note !== undefined) item.note = input.note

  if (input.type === 'sql') {
    const statement = trimName(input.sql?.statement ?? '')
    if (!statement) return err('SQL 语句不能为空')
    item.sql = { statement }
    if (input.sql?.database !== undefined) item.sql.database = input.sql.database
  } else if (input.type === 'env') {
    const key = trimName(input.env?.key ?? '')
    if (!key) return err('环境变量名不能为空')
    const action = input.env?.action ?? 'set'
    if (!isEnvAction(action)) return err('环境变量操作无效')
    if (action === 'set' && typeof input.env?.value !== 'string') return err('set 操作必须提供 value')
    item.env = { key, action }
    if (input.env?.value !== undefined) item.env.value = input.env.value
  } else if (input.type === 'other') {
    if (input.other) item.other = { ...input.other }
  } else {
    return err('事项类型无效')
  }

  return ok(copyFile(file, { items: [...file.items, item] }))
}

export function updateItem(file: ReleaseFile, input: {
  id: string
  now: string
  title?: string
  note?: string
  sql?: { statement?: string; database?: string }
  env?: { key?: string; value?: string; action?: EnvAction }
  other?: { detail?: string }
}): ModelResult<ReleaseFile> {
  const current = findItem(file, input.id)
  if (!current) return err('事项不存在')
  if (input.sql !== undefined && current.type !== 'sql') return err('不能修改事项类型或环境')
  if (input.env !== undefined && current.type !== 'env') return err('不能修改事项类型或环境')
  if (input.other !== undefined && current.type !== 'other') return err('不能修改事项类型或环境')

  const next: ReleaseItem = { ...current }
  if (current.sql) next.sql = { ...current.sql }
  if (current.env) next.env = { ...current.env }
  if (current.other) next.other = { ...current.other }

  if (input.title !== undefined) {
    const title = trimName(input.title)
    if (!title) return err('标题不能为空')
    next.title = title
  }
  if (input.note !== undefined) next.note = input.note

  if (input.sql && current.type === 'sql') {
    const sql = { ...(next.sql ?? { statement: '' }) }
    if (input.sql.statement !== undefined) {
      const statement = trimName(input.sql.statement)
      if (!statement) return err('SQL 语句不能为空')
      sql.statement = statement
    }
    if (input.sql.database !== undefined) sql.database = input.sql.database
    next.sql = sql
  }

  if (input.env && current.type === 'env') {
    const env = { ...(next.env ?? { key: '', action: 'set' as EnvAction }) }
    if (input.env.key !== undefined) {
      const key = trimName(input.env.key)
      if (!key) return err('环境变量名不能为空')
      env.key = key
    }
    if (input.env.action !== undefined) {
      if (!isEnvAction(input.env.action)) return err('环境变量操作无效')
      env.action = input.env.action
    }
    if (input.env.value !== undefined) env.value = input.env.value
    if (env.action === 'set' && typeof env.value !== 'string') return err('set 操作必须提供 value')
    next.env = env
  }

  if (input.other && current.type === 'other') {
    next.other = { ...next.other, ...input.other }
  }

  next.updatedAt = input.now
  return ok(replaceItem(file, next))
}

export function archiveItem(
  file: ReleaseFile,
  input: { id: string; now: string },
): ModelResult<ReleaseFile> {
  const current = findItem(file, input.id)
  if (!current) return err('事项不存在')
  if (current.status === 'archived') return ok(file)
  return ok(replaceItem(file, {
    ...current,
    status: 'archived',
    archivedAt: input.now,
    updatedAt: input.now,
  }))
}

export function reopenItem(
  file: ReleaseFile,
  input: { id: string; now: string },
): ModelResult<ReleaseFile> {
  const current = findItem(file, input.id)
  if (!current) return err('事项不存在')
  if (current.status === 'open') return ok(file)
  const next: ReleaseItem = {
    ...current,
    status: 'open',
    updatedAt: input.now,
  }
  delete next.archivedAt
  return ok(replaceItem(file, next))
}

export function listItems(file: ReleaseFile, envId: string, status: ItemStatus): ReleaseItem[] {
  const items = file.items.filter((item) => item.envId === envId && item.status === status)
  if (status === 'open') {
    return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }
  return items.sort((a, b) => {
    if (a.archivedAt === undefined && b.archivedAt === undefined) return 0
    if (a.archivedAt === undefined) return 1
    if (b.archivedAt === undefined) return -1
    return b.archivedAt.localeCompare(a.archivedAt)
  })
}
