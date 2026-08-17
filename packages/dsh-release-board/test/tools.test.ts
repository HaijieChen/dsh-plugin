import { describe, expect, it } from 'vitest'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { ReleaseStore, type StoreIo } from '../src/store.ts'
import { createTools, type ToolDeps } from '../src/tools.ts'

const GUIDANCE = '本插件不执行 SQL、不改远程环境变量；先 release_items，用 bash 或 SSH 执行，失败把原因写入 note 且不要 release_done，成功再归档。'
const SECRET = 'super-secret-env-value'

function memoryIo(initial?: Record<string, string>): StoreIo & { files: Record<string, string>; modes: Record<number | string, number> } {
  const files = { ...(initial ?? {}) }
  const modes: Record<string, number> = {}
  return {
    files,
    modes,
    async readFile(path) {
      if (!(path in files)) {
        const err = new Error('ENOENT') as NodeJS.ErrnoException
        err.code = 'ENOENT'
        throw err
      }
      return files[path]!
    },
    async writeFile(path, data, mode) {
      files[path] = data
      modes[path] = mode
    },
    async mkdir() {},
    async rename(from, to) {
      files[to] = files[from]!
      delete files[from]
      modes[to] = modes[from]!
      delete modes[from]
    },
    async chmod(path, mode) {
      modes[path] = mode
    },
  }
}

function fakeExec(cwd?: string): ToolRunContext {
  return {
    signal: new AbortController().signal,
    agent: { session: { header: { cwd } } },
  } as ToolRunContext
}

function setup(overrides: Partial<ToolDeps> = {}) {
  const io = memoryIo()
  let n = 0
  const deps: ToolDeps = {
    store: new ReleaseStore(io),
    now: () => '2026-08-17T00:00:00.000Z',
    id: () => `id-${++n}`,
    cwdOf: exec => exec.agent?.session.header.cwd,
    ...overrides,
  }
  const tools = createTools(deps)
  const byName = Object.fromEntries(tools.map(tool => [tool.name, tool])) as Record<string, ToolDefinition>
  return { io, deps, tools, byName, exec: fakeExec('/proj') }
}

function renderText(tool: ToolDefinition, args: unknown, value: unknown): string {
  return tool.output.render(args, value as never)
    .map(block => (block.type === 'text' ? block.text ?? '' : ''))
    .join('')
}

describe('createTools', () => {
  it('registers tools in envs, items, add, update, done, reopen order', () => {
    const { tools } = setup()
    expect(tools.map(tool => tool.name)).toEqual([
      'release_envs',
      'release_items',
      'release_add',
      'release_update',
      'release_done',
      'release_reopen',
    ])
    for (const tool of tools) {
      expect(tool.description).toContain(GUIDANCE)
    }
  })

  it('release_envs with no op lists empty; create then list shows it', async () => {
    const { byName, exec } = setup()
    const empty = await byName.release_envs!.execute({}, exec) as {
      ok: boolean
      environments?: Array<{ name: string }>
    }
    expect(empty).toMatchObject({ ok: true, environments: [] })

    const created = await byName.release_envs!.execute({ op: 'create', name: '测试' }, exec) as {
      ok: boolean
    }
    expect(created.ok).toBe(true)

    const listed = await byName.release_envs!.execute({}, exec) as {
      ok: boolean
      environments?: Array<{ name: string }>
    }
    expect(listed.ok).toBe(true)
    expect(listed.environments?.map(env => env.name)).toEqual(['测试'])
  })

  it('release_add sql without statement returns ok:false', async () => {
    const { byName, exec } = setup()
    await byName.release_envs!.execute({ op: 'create', name: '测试' }, exec)
    const result = await byName.release_add!.execute({
      envId: 'id-1',
      type: 'sql',
      title: '跑迁移',
    }, exec) as { ok: boolean; error?: string }
    expect(result.ok).toBe(false)
    expect(result.error).toBeTruthy()
  })

  it('release_add other then done/reopen through release_items', async () => {
    const { byName, exec } = setup()
    await byName.release_envs!.execute({ op: 'create', name: '测试' }, exec)

    const added = await byName.release_add!.execute({
      envId: 'id-1',
      type: 'other',
      title: '检查日志',
      detail: '看 error.log',
    }, exec) as { ok: boolean }
    expect(added.ok).toBe(true)

    const open = await byName.release_items!.execute({ envId: 'id-1' }, exec) as {
      ok: boolean
      items?: Array<{ id: string; title: string; status: string }>
    }
    expect(open.ok).toBe(true)
    expect(open.items).toHaveLength(1)
    expect(open.items?.[0]).toMatchObject({ title: '检查日志', status: 'open' })
    const itemId = open.items![0]!.id

    const done = await byName.release_done!.execute({ id: itemId }, exec) as { ok: boolean }
    expect(done.ok).toBe(true)

    const archived = await byName.release_items!.execute({ envId: 'id-1', status: 'archived' }, exec) as {
      ok: boolean
      items?: Array<{ id: string; status: string }>
    }
    expect(archived.items?.map(item => item.id)).toEqual([itemId])
    expect(archived.items?.[0]?.status).toBe('archived')

    const reopened = await byName.release_reopen!.execute({ id: itemId }, exec) as { ok: boolean }
    expect(reopened.ok).toBe(true)

    const openAgain = await byName.release_items!.execute({ envId: 'id-1' }, exec) as {
      ok: boolean
      items?: Array<{ id: string; status: string }>
    }
    expect(openAgain.items?.map(item => item.id)).toEqual([itemId])
    expect(openAgain.items?.[0]?.status).toBe('open')
  })

  it('release_update writes note and render omits env value', async () => {
    const { byName, exec } = setup()
    await byName.release_envs!.execute({ op: 'create', name: '测试' }, exec)
    await byName.release_add!.execute({
      envId: 'id-1',
      type: 'env',
      title: '改密钥',
      key: 'API_TOKEN',
      value: SECRET,
      action: 'set',
    }, exec)

    const listed = await byName.release_items!.execute({ envId: 'id-1' }, exec) as {
      ok: boolean
      items?: Array<{ id: string }>
    }
    const itemId = listed.items![0]!.id

    const updated = await byName.release_update!.execute({
      id: itemId,
      note: '已写入远端',
    }, exec) as { ok: boolean }
    expect(updated.ok).toBe(true)

    const after = await byName.release_items!.execute({ envId: 'id-1' }, exec) as {
      ok: boolean
      items?: Array<{ note?: string; env?: { key: string; action: string; value?: string } }>
    }
    expect(after.items?.[0]?.note).toBe('已写入远端')
    expect(after.items?.[0]?.env).toMatchObject({ key: 'API_TOKEN', action: 'set' })

    const rendered = [
      renderText(byName.release_update!, { id: itemId, note: '已写入远端' }, updated),
      renderText(byName.release_items!, { envId: 'id-1' }, after),
    ].join('\n')
    expect(rendered).toContain('API_TOKEN')
    expect(rendered).toContain('set')
    expect(rendered).not.toContain(SECRET)
  })

  it('missing cwd and no configured storePath returns 工作区 error', async () => {
    const { byName } = setup()
    const result = await byName.release_envs!.execute({}, fakeExec()) as {
      ok: boolean
      error?: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toContain('工作区')
  })
})
