import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { AskUser, SessionIo } from '../src/session.ts'
import { SessionHub } from '../src/session.ts'
import { Config, SSHX_GUIDANCE } from '../src/index.ts'
import { ConfigStore } from '../src/store.ts'
import { createTools } from '../src/tools.ts'

function scriptedIo(): SessionIo {
  let buffer = '请输入短信验证码:'
  return {
    write(data: string) {
      if (data === '123456\n') {
        buffer += '\n[1] test-enapi  115.227.41.21\n[2] other  10.0.0.2\n请选择主机:'
      } else if (data === '1\n' || data === 'test-enapi\n') {
        buffer += '\nme@web:~$ '
      } else if (data === 'whoami\n') {
        buffer += '\nroot\nme@web:~$ '
      }
    },
    readSince(offset: number) {
      return buffer.slice(offset)
    },
    close() {},
  }
}

function queuedAsk(sms: string[]): AskUser {
  const smsQueue = [...sms]
  return {
    async sms() {
      const next = smsQueue.shift()
      if (next === undefined) throw new Error('用户未提供验证码')
      return next
    },
  }
}

function runCtx(ownerId = 'owner-a', signal = new AbortController().signal): ToolRunContext {
  return {
    signal,
    agent: { id: ownerId },
  } as unknown as ToolRunContext
}

function ownerlessCtx(): ToolRunContext {
  return { signal: new AbortController().signal } as ToolRunContext
}

function renderText(tool: { output: { render: (args: unknown, value: never) => Array<{ type: string; text?: string }> } }, args: unknown, value: unknown): string {
  return tool.output.render(args, value as never).map((block) => (block.type === 'text' ? block.text ?? '' : '')).join('')
}

describe('createTools', () => {
  const hubs: SessionHub[] = []

  afterEach(() => {
    while (hubs.length > 0) hubs.pop()?.dispose()
  })

  function setup(smsCodes = ['123456']) {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-tools-'))
    const keyPath = join(dir, 'id')
    writeFileSync(keyPath, 'k')
    const store = new ConfigStore(join(dir, 'cfg.json'), () => 1)
    const hub = new SessionHub({
      store,
      ask: queuedAsk(smsCodes),
      openIo: async () => scriptedIo(),
      waitSliceMs: 50,
    })
    hubs.push(hub)
    const tools = createTools(hub, store)
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
    return { dir, keyPath, store, hub, tools, byName }
  }

  it('returns one canonical search tool and hides discovery from connect', () => {
    const { tools, byName } = setup()
    expect(tools.map((tool) => tool.name)).toEqual([
      'sshx_list',
      'sshx_add',
      'sshx_search_assets',
      'sshx_connect',
      'sshx_exec',
      'sshx_send',
      'sshx_read',
      'sshx_sessions',
      'sshx_close',
    ])
    expect(byName.sshx_connect?.timeoutMs).toBe(360000)
    expect(byName.sshx_search_assets?.timeoutMs).toBe(1200000)
    expect(byName.sshx_search_assets?.parameters).toMatchObject({ additionalProperties: false })
    expect(byName.sshx_connect?.parameters).toMatchObject({
      additionalProperties: false,
      required: expect.arrayContaining(['alias', 'target']),
    })
    expect((byName.sshx_connect?.parameters as { properties?: object }).properties).not.toHaveProperty('discover')
    expect(SSHX_GUIDANCE).toContain('sshx_search_assets')
    expect(SSHX_GUIDANCE).not.toContain('先查询项目的云效流水线')
    expect(SSHX_GUIDANCE).toContain('不要让用户选择资源机')
    expect(byName.sshx_search_assets?.description).toContain('cache')
    expect(byName.sshx_connect?.description).toContain('Only SMS')
    expect(Config({}).inventoryTtlMs).toBe(24 * 60 * 60_000)
    expect(() => Config({ inventoryTtlMs: 999 })).toThrow()
    expect(() => Config({ inventoryTtlMs: 366 * 24 * 60 * 60_000 })).toThrow()
  })

  it('rejects undeclared search and connect fields at the public contract boundary', async () => {
    const { byName } = setup()

    await expect(byName.sshx_search_assets!.execute(
      { alias: 'b1', query: 'app', refreshh: true },
      ownerlessCtx(),
    )).rejects.toThrow(/refreshh|additional/i)
    await expect(byName.sshx_connect!.execute(
      { alias: 'b1', target: 'app', discover: true },
      runCtx(),
    )).rejects.toThrow(/discover|additional/i)
  })

  it('searches fresh cache ownerlessly with exact-tier uniqueness', async () => {
    const { byName, store, hub } = setup()
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me' })
    const token = store.beginInventoryRefresh('b1')!
    store.commitInventory(token, [
      { name: 'api', ip: '10.0.0.1' },
      { name: 'api-test', ip: '10.0.0.2' },
    ], { complete: true })

    const result = await byName.sshx_search_assets!.execute(
      { alias: 'b1', query: 'API' },
      ownerlessCtx(),
    ) as Record<string, unknown>

    expect(result).toEqual(expect.objectContaining({
      status: 'unique',
      source: 'cache',
      alias: 'b1',
      query: 'API',
      freshness: 'fresh',
      fullMatchCount: 1,
      resolvedTarget: '10.0.0.1',
      candidates: [{ name: 'api', ip: '10.0.0.1', provenance: 'discovered', reason: 'exact-name' }],
    }))
    const noMatch = await byName.sshx_search_assets!.execute(
      { alias: 'b1', query: 'missing-resource' },
      ownerlessCtx(),
    ) as Record<string, unknown>
    expect(noMatch).toEqual(expect.objectContaining({ status: 'no-match', fullMatchCount: 0 }))
    expect(noMatch).not.toHaveProperty('resolvedTarget')
    expect(hub.list('owner-a')).toEqual([])
  })

  it('keeps ambiguity based on the full best tier when candidates are truncated', async () => {
    const { byName, store } = setup()
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me' })
    const token = store.beginInventoryRefresh('b1')!
    store.commitInventory(token, [
      { name: 'api', ip: '10.0.0.1' },
      { name: 'api', ip: '10.0.0.2' },
    ], { complete: true })

    const result = await byName.sshx_search_assets!.execute(
      { alias: 'b1', query: 'api', limit: 1 },
      ownerlessCtx(),
    ) as Record<string, unknown>

    expect(result).toEqual(expect.objectContaining({
      status: 'ambiguous',
      fullMatchCount: 2,
      candidates: [expect.objectContaining({ ip: '10.0.0.1' })],
    }))
    expect(result).not.toHaveProperty('resolvedTarget')
  })

  it('returns structured invalid, missing, and refresh-required states without an owner', async () => {
    const { byName, store } = setup()
    store.upsert({ alias: 'legacy', host: 'bastion.example', user: 'me' })
    store.addAsset('legacy', { name: 'legacy-app', ip: '10.0.0.8' })
    const search = byName.sshx_search_assets!

    const invalid = await search.execute({ alias: 'legacy', query: '999.999.999.999' }, ownerlessCtx()) as Record<string, unknown>
    const invalidBeforeAlias = await search.execute({ alias: 'missing', query: '   ' }, ownerlessCtx()) as Record<string, unknown>
    const invalidAlias = await search.execute({ alias: 'bad alias', query: 'app' }, ownerlessCtx()) as Record<string, unknown>
    const missing = await search.execute({ alias: 'missing', query: 'app' }, ownerlessCtx()) as Record<string, unknown>
    const manual = await search.execute({ alias: 'legacy', query: 'legacy-app' }, ownerlessCtx()) as Record<string, unknown>
    const partialManual = await search.execute({ alias: 'legacy', query: 'legacy-' }, ownerlessCtx()) as Record<string, unknown>

    expect(invalid).toEqual(expect.objectContaining({ status: 'invalid', fullMatchCount: 0 }))
    expect(invalidBeforeAlias).toEqual(expect.objectContaining({ status: 'invalid', fullMatchCount: 0 }))
    expect(invalidAlias).toEqual(expect.objectContaining({ status: 'invalid', fullMatchCount: 0 }))
    expect(missing).toEqual(expect.objectContaining({ status: 'missing', fullMatchCount: 0 }))
    expect(manual).toEqual(expect.objectContaining({
      status: 'unique',
      freshness: 'unknown',
      fullMatchCount: 1,
      resolvedTarget: '10.0.0.8',
    }))
    expect(partialManual).toEqual(expect.objectContaining({
      status: 'refresh-required',
      freshness: 'unknown',
      fullMatchCount: 1,
    }))
    expect(partialManual).not.toHaveProperty('resolvedTarget')
  })

  it('marks an expired authoritative inventory as refresh-required without network access', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-tools-stale-'))
    let now = 1
    const store = new ConfigStore(join(dir, 'cfg.json'), () => now)
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me' })
    const token = store.beginInventoryRefresh('b1')!
    store.commitInventory(token, [{ name: 'api', ip: '10.0.0.1' }], { complete: true })
    now = 1_001
    let refreshCalls = 0
    const hub = {
      refreshInventory() { refreshCalls++; throw new Error('must not refresh') },
    } as unknown as SessionHub
    const search = createTools(hub, store, undefined, { inventoryTtlMs: 1_000 })
      .find((tool) => tool.name === 'sshx_search_assets')!

    const result = await search.execute({ alias: 'b1', query: 'api' }, ownerlessCtx()) as Record<string, unknown>

    expect(result).toEqual(expect.objectContaining({
      status: 'refresh-required',
      freshness: 'stale',
      fullMatchCount: 1,
    }))
    expect(result).not.toHaveProperty('resolvedTarget')
    expect(refreshCalls).toBe(0)
  })

  it('never reports unique when the only matching row has no safe target', async () => {
    const { byName, store } = setup()
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me' })
    const token = store.beginInventoryRefresh('b1')!
    store.commitInventory(token, [{ name: '999.999.999.999' }], { complete: true })

    const result = await byName.sshx_search_assets!.execute(
      { alias: 'b1', query: '999.' },
      ownerlessCtx(),
    ) as Record<string, unknown>

    expect(result).toMatchObject({ status: 'no-match', fullMatchCount: 0, candidates: [] })
    expect(result).not.toHaveProperty('resolvedTarget')
  })

  it('requires an owner before refresh and preflights a ready alias without reset', async () => {
    const { byName, store, hub } = setup(['123456'])
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me' })
    const search = byName.sshx_search_assets!

    const ownerless = await search.execute(
      { alias: 'b1', query: 'app', refresh: true },
      ownerlessCtx(),
    ) as Record<string, unknown>
    expect(ownerless).toEqual(expect.objectContaining({
      status: 'refresh-failed',
      errorCode: 'owner-required',
    }))
    expect(hub.list('owner-a')).toEqual([])

    const ready = await byName.sshx_connect!.execute(
      { alias: 'b1', target: 'test-enapi' },
      runCtx(),
    ) as { sessionId?: string }
    const preflight = await search.execute(
      { alias: 'b1', query: 'app', refresh: true },
      runCtx(),
    ) as Record<string, unknown>

    expect(preflight).toEqual(expect.objectContaining({
      status: 'reset-required',
      inventoryMutated: false,
      resetPerformed: false,
      sessionId: ready.sessionId,
      sessionStatus: 'ready',
      recovery: 'acknowledge-reset',
    }))
    expect(hub.list('owner-a')).toContainEqual(expect.objectContaining({ sessionId: ready.sessionId }))
  })

  it('reruns the same query after a successful refresh and returns the PTY handoff', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-tools-refresh-'))
    const store = new ConfigStore(join(dir, 'cfg.json'), () => 1)
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me' })
    const hub = {
      async refreshInventory(_ownerId: string, alias: string) {
        const token = store.beginInventoryRefresh(alias)!
        const committed = store.commitInventory(token, [{ name: 'api', ip: '10.0.0.1' }], { complete: true })
        if (!committed.ok) throw new Error(committed.reason)
        return {
          ok: true as const,
          kind: 'inventory-refreshed' as const,
          alias,
          inventoryMutated: true,
          resetPerformed: false,
          session: { sessionId: 's-refresh', status: 'awaiting-host' as const },
          inventory: {
            revision: committed.revision,
            generation: committed.generation,
            committedAt: committed.committedAt,
          },
          recovery: 'connect' as const,
        }
      },
    } as unknown as SessionHub
    const search = createTools(hub, store).find((tool) => tool.name === 'sshx_search_assets')!

    const result = await search.execute(
      { alias: 'b1', query: 'api', refresh: true },
      runCtx(),
    ) as Record<string, unknown>

    expect(result).toEqual(expect.objectContaining({
      status: 'unique',
      source: 'refreshed',
      freshness: 'fresh',
      resolvedTarget: '10.0.0.1',
      inventoryMutated: true,
      resetPerformed: false,
      sessionId: 's-refresh',
      sessionStatus: 'awaiting-host',
      recovery: 'connect',
      inventoryRevision: 1,
      refreshedAt: 1,
    }))
    expect(result).not.toHaveProperty('screen')
  })

  it('does not advertise connect recovery for unresolved post-refresh searches', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-tools-refresh-unresolved-'))
    const store = new ConfigStore(join(dir, 'cfg.json'), () => 1)
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me' })
    const hub = {
      async refreshInventory(_ownerId: string, alias: string) {
        const token = store.beginInventoryRefresh(alias)!
        const committed = store.commitInventory(token, [
          { name: 'api-east', ip: '10.0.0.1' },
          { name: 'api-west', ip: '10.0.0.2' },
        ], { complete: true })
        if (!committed.ok) throw new Error(committed.reason)
        return {
          ok: true as const,
          kind: 'inventory-refreshed' as const,
          alias,
          inventoryMutated: true,
          resetPerformed: false,
          session: { sessionId: 's-refresh', status: 'awaiting-host' as const },
          inventory: {
            revision: committed.revision,
            generation: committed.generation,
            committedAt: committed.committedAt,
          },
          recovery: 'connect' as const,
        }
      },
    } as unknown as SessionHub
    const search = createTools(hub, store).find((tool) => tool.name === 'sshx_search_assets')!

    const ambiguous = await search.execute(
      { alias: 'b1', query: 'api', refresh: true },
      runCtx(),
    ) as Record<string, unknown>
    const missing = await search.execute(
      { alias: 'b1', query: 'database', refresh: true },
      runCtx(),
    ) as Record<string, unknown>

    expect(ambiguous).toMatchObject({ status: 'ambiguous', source: 'refreshed' })
    expect(missing).toMatchObject({ status: 'no-match', source: 'refreshed' })
    expect(ambiguous).not.toHaveProperty('recovery')
    expect(missing).not.toHaveProperty('recovery')
  })

  it('sshx_add then sshx_list shows alias and keyReady', async () => {
    const { byName, keyPath, store } = setup()
    await byName.sshx_add!.execute(
      {
        alias: 'b1',
        host: 'bastion.example',
        user: 'me',
        keyPath,
        defaultTarget: 'sidebar-only-target',
      },
      runCtx(),
    )
    store.addAsset('b1', { name: 'manual-app', ip: '10.0.0.8' })
    const listed = (await byName.sshx_list!.execute({}, runCtx())) as {
      hosts: Array<{ alias: string; keyReady: boolean; resourceCount: number }>
    }
    expect(listed.hosts[0]?.alias).toBe('b1')
    expect(listed.hosts[0]?.keyReady).toBe(true)
    expect(listed.hosts[0]?.resourceCount).toBe(1)
    expect(listed.hosts[0]).not.toHaveProperty('assets')
    expect(listed.hosts[0]).not.toHaveProperty('defaultTarget')
    expect(JSON.stringify(listed)).not.toContain('manual-app')
    expect(JSON.stringify(listed)).not.toContain('sidebar-only-target')
  })

  it('sshx_add does not echo passphrase in render text', async () => {
    const { byName, keyPath } = setup()
    const args = {
      alias: 'b1',
      host: 'bastion.example',
      user: 'me',
      keyPath,
      passphrase: 's3cret-pass',
    }
    const value = await byName.sshx_add!.execute(args, runCtx())
    const rendered = renderText(byName.sshx_add!, args, value)
    expect(rendered).not.toContain('s3cret-pass')
    expect(JSON.stringify(value)).not.toContain('s3cret-pass')
  })

  it('sshx_connect rejects missing or blank targets before owner or network work', async () => {
    const { byName, hub } = setup()

    await expect(byName.sshx_connect!.execute({ alias: 'b1' }, ownerlessCtx()))
      .rejects.toThrow(/target|required/i)
    await expect(byName.sshx_connect!.execute(
      { alias: 'b1', target: '   ', reset: true },
      ownerlessCtx(),
    )).rejects.toThrow(/target|required|non-empty/i)
    expect(hub.list('owner-a')).toEqual([])
  })

  it('sshx_connect omits inventoryComplete from the public tool result', async () => {
    const { byName, keyPath } = setup()
    await byName.sshx_add!.execute(
      { alias: 'b1', host: 'bastion.example', user: 'me', keyPath },
      runCtx(),
    )

    const result = await byName.sshx_connect!.execute(
      { alias: 'b1', target: 'missing-host' },
      runCtx(),
    ) as Record<string, unknown>

    expect(result.ok).toBe(false)
    expect(result.status).toBe('awaiting-host')
    expect(result).not.toHaveProperty('inventoryComplete')
  })

  it('sshx_exec whoami stdout contains root', async () => {
    const { byName, keyPath } = setup()
    await byName.sshx_add!.execute(
      { alias: 'b1', host: 'bastion.example', user: 'me', keyPath },
      runCtx(),
    )
    await byName.sshx_connect!.execute({ alias: 'b1', target: '115.227.41.21' }, runCtx())
    const result = (await byName.sshx_exec!.execute(
      { alias: 'b1', command: 'whoami' },
      runCtx(),
    )) as { ok: boolean; stdout: string }
    expect(result.stdout).toContain('root')
  })

  it('sshx_sessions lists status ready', async () => {
    const { byName, keyPath } = setup()
    await byName.sshx_add!.execute(
      { alias: 'b1', host: 'bastion.example', user: 'me', keyPath },
      runCtx(),
    )
    await byName.sshx_connect!.execute({ alias: 'b1', target: '115.227.41.21' }, runCtx())
    const result = (await byName.sshx_sessions!.execute({}, runCtx())) as {
      sessions: Array<{ status: string }>
    }
    expect(result.sessions.some((session) => session.status === 'ready')).toBe(true)
  })

  it('isolates sessions and session ids by tool owner', async () => {
    const { byName, keyPath } = setup(['123456', '123456'])
    await byName.sshx_add!.execute(
      { alias: 'b1', host: 'bastion.example', user: 'me', keyPath },
      runCtx(),
    )
    const first = (await byName.sshx_connect!.execute(
      { alias: 'b1', target: '115.227.41.21' },
      runCtx('owner-a'),
    )) as { sessionId?: string }
    const second = (await byName.sshx_connect!.execute(
      { alias: 'b1', target: '115.227.41.21' },
      runCtx('owner-b'),
    )) as { sessionId?: string }

    expect(first.sessionId).toBeDefined()
    expect(second.sessionId).toBeDefined()
    expect(second.sessionId).not.toBe(first.sessionId)
    const ownerASessions = (await byName.sshx_sessions!.execute({}, runCtx('owner-a'))) as {
      sessions: Array<{ sessionId: string }>
    }
    const ownerBSessions = (await byName.sshx_sessions!.execute({}, runCtx('owner-b'))) as {
      sessions: Array<{ sessionId: string }>
    }
    expect(ownerASessions.sessions.map((row) => row.sessionId)).toEqual([first.sessionId])
    expect(ownerBSessions.sessions.map((row) => row.sessionId)).toEqual([second.sessionId])

    const crossExec = (await byName.sshx_exec!.execute(
      { sessionId: first.sessionId, command: 'whoami' },
      runCtx('owner-b'),
    )) as { ok: boolean; error?: string }
    expect(crossExec.ok).toBe(false)
    expect(crossExec.error).toMatch(/session not found/)
    const crossClose = (await byName.sshx_close!.execute(
      { sessionId: first.sessionId },
      runCtx('owner-b'),
    )) as { closed: number }
    expect(crossClose.closed).toBe(0)
  })

  it('fails closed when a runtime tool has no Agent owner', async () => {
    const { byName } = setup()
    const connect = await byName.sshx_connect!.execute({ alias: 'b1', target: 'app' }, ownerlessCtx()) as { error?: string }
    const sessions = await byName.sshx_sessions!.execute({}, ownerlessCtx()) as { error?: string }
    const close = await byName.sshx_close!.execute({}, ownerlessCtx()) as { error?: string }
    expect(connect.error).toMatch(/agent-owned session required/)
    expect(sessions.error).toMatch(/agent-owned session required/)
    expect(close.error).toMatch(/agent-owned session required/)
  })

  it('sshx_close then sshx_exec returns error mentioning reconnect / connect', async () => {
    const { byName, keyPath } = setup()
    await byName.sshx_add!.execute(
      { alias: 'b1', host: 'bastion.example', user: 'me', keyPath },
      runCtx(),
    )
    await byName.sshx_connect!.execute({ alias: 'b1', target: '115.227.41.21' }, runCtx())
    await byName.sshx_close!.execute({ alias: 'b1' }, runCtx())
    const result = (await byName.sshx_exec!.execute(
      { alias: 'b1', command: 'whoami' },
      runCtx(),
    )) as { ok: boolean; error?: string }
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/reconnect|connect/i)
  })

  it('sshx_send and sshx_read execute on the ready session', async () => {
    const { byName, keyPath } = setup()
    await byName.sshx_add!.execute(
      { alias: 'b1', host: 'bastion.example', user: 'me', keyPath },
      runCtx(),
    )
    await byName.sshx_connect!.execute({ alias: 'b1', target: '115.227.41.21' }, runCtx())
    const sent = (await byName.sshx_send!.execute({ alias: 'b1', data: 'x' }, runCtx())) as {
      ok: boolean
    }
    const read = (await byName.sshx_read!.execute({ alias: 'b1' }, runCtx())) as { ok: boolean }
    expect(sent.ok).toBe(true)
    expect(read.ok).toBe(true)
  })

  it('0-row menu connect render includes screen not unknown error', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-tools-'))
    const keyPath = join(dir, 'id')
    writeFileSync(keyPath, 'k')
    const store = new ConfigStore(join(dir, 'cfg.json'), () => 1)
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me', keyPath })
    let buffer = '请输入短信验证码:'
    const io: SessionIo = {
      write(data: string) {
        if (data === '123456\n') {
          buffer += '\n请选择主机:\n(unparsed menu)\n'
        }
      },
      readSince(offset: number) {
        return buffer.slice(offset)
      },
      close() {},
    }
    const hub = new SessionHub({
      store,
      ask: queuedAsk(['123456']),
      openIo: async () => io,
      waitSliceMs: 50,
    })
    hubs.push(hub)
    const tools = createTools(hub, store)
    const connect = tools.find((tool) => tool.name === 'sshx_connect')!
    const args = { alias: 'b1', target: 'missing-resource' }
    const value = await connect.execute(args, runCtx())
    const rendered = renderText(connect, args, value)
    expect(rendered).not.toMatch(/unknown error/i)
    expect(rendered).toMatch(/请选择主机|\(unparsed menu\)/i)
  })

  it('sshx_exec abort releases the alias lock', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-tools-'))
    const keyPath = join(dir, 'id')
    writeFileSync(keyPath, 'k')
    const store = new ConfigStore(join(dir, 'cfg.json'), () => 1)
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me', keyPath })
    let buffer = '请输入短信验证码:'
    const io: SessionIo = {
      write(data: string) {
        if (data === '123456\n') {
          buffer += '\n[1] test-enapi  115.227.41.21\n请选择主机:'
        } else if (data === '1\n') {
          buffer += '\nme@web:~$ '
        } else if (data === 'whoami\n') {
          buffer += '\nroot\nme@web:~$ '
        }
      },
      readSince(offset: number) {
        return buffer.slice(offset)
      },
      close() {},
    }
    const hub = new SessionHub({
      store,
      ask: queuedAsk(['123456']),
      openIo: async () => io,
      waitSliceMs: 10,
      execTimeoutMs: 5_000,
    })
    hubs.push(hub)
    const tools = createTools(hub, store)
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
    await byName.sshx_connect!.execute({ alias: 'b1', target: '115.227.41.21' }, runCtx())
    const ac = new AbortController()
    const started = Date.now()
    const pending = byName.sshx_exec!.execute(
      { alias: 'b1', command: 'hang', timeoutMs: 30_000 },
      runCtx('owner-a', ac.signal),
    )
    await new Promise((resolve) => setTimeout(resolve, 30))
    ac.abort()
    const aborted = (await pending) as { ok: boolean }
    expect(aborted.ok).toBe(false)
    expect(Date.now() - started).toBeLessThan(1_000)
    const again = (await byName.sshx_exec!.execute(
      { alias: 'b1', command: 'whoami' },
      runCtx(),
    )) as { ok: boolean; stdout: string; error?: string }
    expect(again.error ?? '').not.toMatch(/busy/i)
    expect(again.ok).toBe(true)
    expect(again.stdout).toContain('root')
  })

  it('sshx_send abort during handshake wait fails quickly', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-tools-'))
    const keyPath = join(dir, 'id')
    writeFileSync(keyPath, 'k')
    const store = new ConfigStore(join(dir, 'cfg.json'), () => 1)
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me', keyPath })
    let buffer = '请输入短信验证码:'
    const io: SessionIo = {
      write(data: string) {
        if (data === '123456\n') {
          buffer += '\n请选择主机:\n(unparsed menu)\n'
        }
      },
      readSince(offset: number) {
        return buffer.slice(offset)
      },
      close() {},
    }
    const hub = new SessionHub({
      store,
      ask: queuedAsk(['123456']),
      openIo: async () => io,
      waitSliceMs: 10,
      execTimeoutMs: 5_000,
    })
    hubs.push(hub)
    const tools = createTools(hub, store)
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
    await byName.sshx_connect!.execute({ alias: 'b1', target: '115.227.41.21' }, runCtx())
    const ac = new AbortController()
    const started = Date.now()
    const pending = byName.sshx_send!.execute(
      { alias: 'b1', data: '1\n' },
      runCtx('owner-a', ac.signal),
    )
    await new Promise((resolve) => setTimeout(resolve, 30))
    ac.abort()
    const aborted = (await pending) as { ok: boolean; error?: string }
    expect(aborted.ok).toBe(false)
    expect(aborted.error).toMatch(/abort/i)
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  it('sshx_read abort during handshake wait fails quickly', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-tools-'))
    const keyPath = join(dir, 'id')
    writeFileSync(keyPath, 'k')
    const store = new ConfigStore(join(dir, 'cfg.json'), () => 1)
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me', keyPath })
    let buffer = '请输入短信验证码:'
    const io: SessionIo = {
      write(data: string) {
        if (data === '123456\n') {
          buffer += '\n请选择主机:\n(unparsed menu)\n'
        }
      },
      readSince(offset: number) {
        return buffer.slice(offset)
      },
      close() {},
    }
    const hub = new SessionHub({
      store,
      ask: queuedAsk(['123456']),
      openIo: async () => io,
      waitSliceMs: 10,
      execTimeoutMs: 5_000,
    })
    hubs.push(hub)
    const tools = createTools(hub, store)
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
    await byName.sshx_connect!.execute({ alias: 'b1', target: '115.227.41.21' }, runCtx())
    const ac = new AbortController()
    const started = Date.now()
    const pending = byName.sshx_read!.execute(
      { alias: 'b1' },
      runCtx('owner-a', ac.signal),
    )
    await new Promise((resolve) => setTimeout(resolve, 30))
    ac.abort()
    const aborted = (await pending) as { ok: boolean; error?: string }
    expect(aborted.ok).toBe(false)
    expect(aborted.error).toMatch(/abort/i)
    expect(Date.now() - started).toBeLessThan(1_000)
  })
})
