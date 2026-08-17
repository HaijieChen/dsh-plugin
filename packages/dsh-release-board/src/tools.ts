import { defineTool, type JsonValue, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import {
  addItem,
  archiveItem,
  createEnvironment,
  deleteEnvironment,
  listItems,
  renameEnvironment,
  reopenItem,
  updateItem,
} from './model.ts'
import { resolveStorePath } from './paths.ts'
import type { ReleaseStore } from './store.ts'
import type { EnvAction, ItemType, ModelResult, ReleaseFile } from './types.ts'

const GUIDANCE = '本插件不执行 SQL、不改远程环境变量；先 release_items，用 bash 或 SSH 执行，失败把原因写入 note 且不要 release_done，成功再归档。'

export interface ToolDeps {
  store: ReleaseStore
  configuredStorePath?: string
  now: () => string
  id: () => string
  cwdOf: (exec: { agent?: { session: { header: { cwd?: string } } } }) => string | undefined
}

type ExecLike = { agent?: { session: { header: { cwd?: string } } } }

type ToolValue = {
  ok: boolean
  error?: string
  environments?: Array<{ id?: string; name?: string }>
  items?: Array<{
    title?: string
    type?: string
    status?: string
    note?: string
    env?: { key?: string; value?: string; action?: string }
  }>
}

const outputSchema = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean' as const, required: true as const },
    error: { type: 'string' as const },
    environments: {
      type: 'array' as const,
      items: { type: 'object' as const, additionalProperties: true as const },
    },
    items: {
      type: 'array' as const,
      items: { type: 'object' as const, additionalProperties: true as const },
    },
  },
}

function text(value: string) {
  return [{ type: 'text' as const, text: value }]
}

function redactItems(items: NonNullable<ToolValue['items']>): NonNullable<ToolValue['items']> {
  return items.map((item) => {
    if (item.type !== 'env' || !item.env) return item
    return { ...item, env: { key: item.env.key, action: item.env.action } }
  })
}

function render(_args: unknown, value: ToolValue) {
  if (!value.ok) return text(value.error ?? '失败')
  const lines: string[] = []
  if (value.environments) {
    if (value.environments.length === 0) lines.push('无环境')
    else for (const env of value.environments) lines.push(env.name ?? '')
  }
  if (value.items) {
    const items = redactItems(value.items)
    if (items.length === 0) lines.push('无事项')
    else {
      for (const item of items) {
        const parts = [item.title, item.status]
        if (item.type === 'env' && item.env) parts.push(item.env.key, item.env.action)
        if (item.note) parts.push(item.note)
        lines.push(parts.filter(Boolean).join(' '))
      }
    }
  }
  return text(lines.join('\n') || 'ok')
}

const output = { schema: outputSchema, render }

function fail(error: string) {
  return { ok: false as const, error }
}

function records<T extends object>(rows: readonly T[]): Array<Record<string, JsonValue>> {
  return rows.map(row => ({ ...row }) as Record<string, JsonValue>)
}

async function withFile(
  deps: ToolDeps,
  exec: ExecLike,
  mutate?: (file: ReleaseFile) => ModelResult<ReleaseFile>,
): Promise<ModelResult<ReleaseFile>> {
  const path = resolveStorePath({
    storePath: deps.configuredStorePath,
    workspaceCwd: deps.cwdOf(exec),
  })
  if (!path.ok) return path
  const loaded = await deps.store.load(path.value)
  if (!loaded.ok) return loaded
  if (!mutate) return loaded
  const next = mutate(loaded.value)
  if (!next.ok) return next
  const saved = await deps.store.save(path.value, next.value)
  if (!saved.ok) return saved
  return next
}

export function createTools(deps: ToolDeps): ToolDefinition[] {
  const cwdOf = deps.cwdOf ?? ((exec: ExecLike) => exec.agent?.session.header.cwd)
  const bound: ToolDeps = { ...deps, cwdOf }

  const envs = defineTool({
    name: 'release_envs',
    description: `列出或管理发布环境（op=create/rename/delete）。${GUIDANCE}`,
    parameters: {
      op: { type: 'string', enum: ['create', 'rename', 'delete'], description: '省略则只列出环境' },
      id: { type: 'string', description: '环境 id（rename/delete 必填）' },
      name: { type: 'string', description: '环境名称（create/rename 必填）' },
    },
    output,
    async execute(args, exec) {
      if (!args.op) {
        const file = await withFile(bound, exec)
        if (!file.ok) return fail(file.error)
        return { ok: true, environments: records(file.value.environments) }
      }
      const file = await withFile(bound, exec, (current) => {
        if (args.op === 'create') {
          return createEnvironment(current, { id: bound.id(), name: args.name ?? '', now: bound.now() })
        }
        if (args.op === 'rename') {
          return renameEnvironment(current, { id: args.id ?? '', name: args.name ?? '' })
        }
        return deleteEnvironment(current, { id: args.id ?? '' })
      })
      if (!file.ok) return fail(file.error)
      return { ok: true, environments: records(file.value.environments) }
    },
  })

  const items = defineTool({
    name: 'release_items',
    description: `列出某环境的待办或已归档事项。${GUIDANCE}`,
    parameters: {
      envId: { type: 'string', required: true, description: '环境 id' },
      status: { type: 'string', enum: ['open', 'archived'], description: '默认 open' },
    },
    output,
    async execute(args, exec) {
      const file = await withFile(bound, exec)
      if (!file.ok) return fail(file.error)
      return { ok: true, items: records(listItems(file.value, args.envId, args.status ?? 'open')) }
    },
  })

  const add = defineTool({
    name: 'release_add',
    description: `新增发布事项，只记账不执行。${GUIDANCE}`,
    parameters: {
      envId: { type: 'string', required: true, description: '环境 id' },
      type: { type: 'string', required: true, enum: ['sql', 'env', 'other'], description: '事项类型' },
      title: { type: 'string', required: true, description: '标题' },
      statement: { type: 'string', description: 'SQL 语句' },
      database: { type: 'string', description: '可选库名' },
      key: { type: 'string', description: '环境变量名' },
      value: { type: 'string', description: '环境变量值（set 必填）' },
      action: { type: 'string', enum: ['set', 'unset'], description: '环境变量操作' },
      detail: { type: 'string', description: '其他事项说明' },
      note: { type: 'string', description: '备注' },
    },
    output,
    async execute(args, exec) {
      const file = await withFile(bound, exec, current => addItem(current, {
        id: bound.id(),
        now: bound.now(),
        envId: args.envId,
        type: args.type as ItemType,
        title: args.title,
        note: args.note,
        sql: args.type === 'sql' ? { statement: args.statement ?? '', database: args.database } : undefined,
        env: args.type === 'env'
          ? { key: args.key ?? '', value: args.value, action: (args.action ?? 'set') as EnvAction }
          : undefined,
        other: args.type === 'other' ? { detail: args.detail } : undefined,
      }))
      if (!file.ok) return fail(file.error)
      return { ok: true }
    },
  })

  const update = defineTool({
    name: 'release_update',
    description: `更新事项标题、当前类型字段或 note。${GUIDANCE}`,
    parameters: {
      id: { type: 'string', required: true, description: '事项 id' },
      title: { type: 'string', description: '标题' },
      note: { type: 'string', description: '备注' },
      statement: { type: 'string', description: 'SQL 语句' },
      database: { type: 'string', description: '可选库名' },
      key: { type: 'string', description: '环境变量名' },
      value: { type: 'string', description: '环境变量值' },
      action: { type: 'string', enum: ['set', 'unset'], description: '环境变量操作' },
      detail: { type: 'string', description: '其他事项说明' },
    },
    output,
    async execute(args, exec) {
      const file = await withFile(bound, exec, (current) => {
        const item = current.items.find(entry => entry.id === args.id)
        if (!item) return { ok: false, error: '事项不存在' }
        return updateItem(current, {
          id: args.id,
          now: bound.now(),
          title: args.title,
          note: args.note,
          sql: item.type === 'sql' && (args.statement !== undefined || args.database !== undefined)
            ? { statement: args.statement, database: args.database }
            : undefined,
          env: item.type === 'env' && (args.key !== undefined || args.value !== undefined || args.action !== undefined)
            ? { key: args.key, value: args.value, action: args.action as EnvAction | undefined }
            : undefined,
          other: item.type === 'other' && args.detail !== undefined ? { detail: args.detail } : undefined,
        })
      })
      if (!file.ok) return fail(file.error)
      return { ok: true }
    },
  })

  const done = defineTool({
    name: 'release_done',
    description: `归档已完成事项。${GUIDANCE}`,
    parameters: {
      id: { type: 'string', required: true, description: '事项 id' },
    },
    output,
    async execute(args, exec) {
      const file = await withFile(bound, exec, current => archiveItem(current, { id: args.id, now: bound.now() }))
      if (!file.ok) return fail(file.error)
      return { ok: true }
    },
  })

  const reopen = defineTool({
    name: 'release_reopen',
    description: `把已归档事项拉回待办。${GUIDANCE}`,
    parameters: {
      id: { type: 'string', required: true, description: '事项 id' },
    },
    output,
    async execute(args, exec) {
      const file = await withFile(bound, exec, current => reopenItem(current, { id: args.id, now: bound.now() }))
      if (!file.ok) return fail(file.error)
      return { ok: true }
    },
  })

  return [envs, items, add, update, done, reopen]
}
