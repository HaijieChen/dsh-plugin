import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { AskUser, SessionIo } from '../src/session.ts'
import { SessionHub } from '../src/session.ts'
import { SSHX_GUIDANCE } from '../src/index.ts'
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

  it('returns tools in list, add, connect, exec, send, read, sessions, close order', () => {
    const { tools, byName } = setup()
    expect(tools.map((tool) => tool.name)).toEqual([
      'sshx_list',
      'sshx_add',
      'sshx_connect',
      'sshx_exec',
      'sshx_send',
      'sshx_read',
      'sshx_sessions',
      'sshx_close',
    ])
    expect(byName.sshx_connect?.timeoutMs).toBe(360000)
    expect(SSHX_GUIDANCE).toContain('云效流水线')
    expect(SSHX_GUIDANCE).toContain('不要让用户选择资源机')
    expect(byName.sshx_connect?.description).toContain('Only SMS')
  })

  it('sshx_add then sshx_list shows alias and keyReady', async () => {
    const { byName, keyPath } = setup()
    await byName.sshx_add!.execute(
      {
        alias: 'b1',
        host: 'bastion.example',
        user: 'me',
        keyPath,
      },
      runCtx(),
    )
    const listed = (await byName.sshx_list!.execute({}, runCtx())) as {
      hosts: Array<{ alias: string; keyReady: boolean }>
    }
    expect(listed.hosts[0]?.alias).toBe('b1')
    expect(listed.hosts[0]?.keyReady).toBe(true)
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

  it('sshx_connect without target returns the menu to the agent', async () => {
    const { byName, keyPath } = setup()
    await byName.sshx_add!.execute(
      { alias: 'b1', host: 'bastion.example', user: 'me', keyPath },
      runCtx(),
    )
    const result = (await byName.sshx_connect!.execute({ alias: 'b1' }, runCtx())) as {
      ok: boolean
      status: string
      error?: string
    }
    expect(result.ok).toBe(false)
    expect(result.status).toBe('awaiting-host')
    expect(result.error).toBe('target is required')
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
    const connect = await byName.sshx_connect!.execute({ alias: 'b1' }, ownerlessCtx()) as { error?: string }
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
    const value = await connect.execute({ alias: 'b1' }, runCtx())
    const rendered = renderText(connect, { alias: 'b1' }, value)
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
