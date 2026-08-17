import { mkdtempSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ConfigStore } from '../src/store.ts'
import type { AskUser, SessionIo } from '../src/session.ts'
import { SessionHub } from '../src/session.ts'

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
      } else if (data === 'true\n') {
        buffer += '\nme@web:~$ '
      } else if (data === 'hang\n') {
        buffer += 'partial-output'
      } else if (data === '000\n') {
        buffer += '验证码错误，请重新输入'
      }
    },
    readSince(offset: number) {
      return buffer.slice(offset)
    },
    close() {},
  }
}

function queuedAsk(sms: string[], host: string[] = ['1']): AskUser & { smsCalls: number; hostCalls: number } {
  const smsQueue = [...sms]
  const hostQueue = [...host]
  const ask = {
    smsCalls: 0,
    hostCalls: 0,
    async sms() {
      ask.smsCalls++
      const next = smsQueue.shift()
      if (next === undefined) throw new Error('用户未提供验证码')
      return next
    },
    async chooseHost() {
      ask.hostCalls++
      const next = hostQueue.shift()
      if (next === undefined) throw new Error('用户未选择主机')
      return next
    },
  }
  return ask
}

function tempStore(): ConfigStore {
  const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
  const keyPath = join(dir, 'id')
  writeFileSync(keyPath, 'k')
  const store = new ConfigStore(join(dir, 'cfg.json'), () => 1)
  store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me', keyPath })
  return store
}

describe('SessionHub', () => {
  const hubs: SessionHub[] = []

  afterEach(() => {
    while (hubs.length > 0) hubs.pop()?.dispose()
  })

  function makeHub(
    ask: AskUser,
    extra?: Partial<ConstructorParameters<typeof SessionHub>[0]>,
  ): SessionHub {
    const hub = new SessionHub({
      store: tempStore(),
      ask,
      openIo: async () => scriptedIo(),
      waitSliceMs: 50,
      ...extra,
    })
    hubs.push(hub)
    return hub
  }

  it('connect without target asks SMS then host and ends ready', async () => {
    const ask = queuedAsk(['123456'], ['1'])
    const hub = makeHub(ask)
    const result = await hub.connect('b1')
    expect(result.ok).toBe(true)
    expect(result.status).toBe('ready')
    expect(result.target).toBe('test-enapi')
    expect(ask.smsCalls).toBe(1)
    expect(ask.hostCalls).toBe(1)
  })

  it('connect with unique IP target asks SMS only and auto-selects', async () => {
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask)
    const result = await hub.connect('b1', { target: '115.227.41.21' })
    expect(result.ok).toBe(true)
    expect(result.status).toBe('ready')
    expect(result.target).toBe('test-enapi')
    expect(ask.smsCalls).toBe(1)
    expect(ask.hostCalls).toBe(0)
  })

  it('SMS ask throw closes the session and empties the list', async () => {
    const ask: AskUser = {
      async sms() {
        throw new Error('用户未提供验证码')
      },
      async chooseHost() {
        throw new Error('should not ask host')
      },
    }
    const hub = makeHub(ask)
    const result = await hub.connect('b1')
    expect(result.ok).toBe(false)
    expect(result.status).toBe('closed')
    expect(hub.list()).toEqual([])
  })

  it('wrong code twice then good code asks SMS three times and becomes ready', async () => {
    const ask = queuedAsk(['000', '000', '123456'], ['1'])
    const hub = makeHub(ask)
    const result = await hub.connect('b1')
    expect(ask.smsCalls).toBe(3)
    expect(result.ok).toBe(true)
    expect(result.status).toBe('ready')
  })

  it('exec whoami after ready returns root', async () => {
    const ask = queuedAsk(['123456'], ['1'])
    const hub = makeHub(ask)
    const connected = await hub.connect('b1')
    const result = await hub.exec({ alias: 'b1' }, 'whoami')
    expect(result.ok).toBe(true)
    expect(result.stdout).toContain('root')
    expect(connected.sessionId).toBeTruthy()
  })

  it('second connect without reset reuses the ready session and does not ask again', async () => {
    const ask = queuedAsk(['123456'], ['1'])
    const hub = makeHub(ask)
    const first = await hub.connect('b1')
    const second = await hub.connect('b1')
    expect(second.ok).toBe(true)
    expect(second.sessionId).toBe(first.sessionId)
    expect(ask.smsCalls).toBe(1)
    expect(ask.hostCalls).toBe(1)
  })

  it('reset true asks SMS again', async () => {
    const ask = queuedAsk(['123456', '123456'], ['1', '1'])
    const hub = makeHub(ask)
    await hub.connect('b1')
    const reset = await hub.connect('b1', { reset: true })
    expect(reset.ok).toBe(true)
    expect(reset.status).toBe('ready')
    expect(ask.smsCalls).toBe(2)
  })

  it('ambiguous target e matches both rows and asks host', async () => {
    const ask = queuedAsk(['123456'], ['1'])
    const hub = makeHub(ask)
    const result = await hub.connect('b1', { target: 'e' })
    expect(result.ok).toBe(true)
    expect(result.status).toBe('ready')
    expect(ask.hostCalls).toBe(1)
  })

  it('parallel connect on the same alias while first is in flight rejects', async () => {
    let releaseSms!: (code: string) => void
    const smsPending = new Promise<string>((resolve) => {
      releaseSms = resolve
    })
    let smsStarted!: () => void
    const started = new Promise<void>((resolve) => {
      smsStarted = resolve
    })
    const ask: AskUser = {
      async sms() {
        smsStarted()
        return smsPending
      },
      async chooseHost() {
        return '1'
      },
    }
    const hub = makeHub(ask)
    const first = hub.connect('b1')
    await started
    const second = await hub.connect('b1')
    expect(second.ok).toBe(false)
    expect(second.error).toMatch(/busy/i)
    releaseSms('123456')
    const ready = await first
    expect(ready.ok).toBe(true)
    expect(ready.status).toBe('ready')
  })

  it('close by alias empties the list', async () => {
    const ask = queuedAsk(['123456'], ['1'])
    const hub = makeHub(ask)
    await hub.connect('b1')
    expect(hub.list().length).toBe(1)
    const closed = hub.close({ alias: 'b1' })
    expect(closed.ok).toBe(true)
    expect(hub.list()).toEqual([])
  })

  it('closes after three SMS asks that never leave the SMS prompt', async () => {
    let buffer = '请输入短信验证码:'
    const io: SessionIo = {
      write() {
        buffer += '请输入短信验证码:'
      },
      readSince(offset: number) {
        return buffer.slice(offset)
      },
      close() {},
    }
    const ask = queuedAsk(['111', '222', '333', '444', '555'], ['1'])
    const hub = makeHub(ask, { openIo: async () => io })
    const result = await hub.connect('b1')
    expect(ask.smsCalls).toBe(3)
    expect(result.ok).toBe(false)
    expect(result.status).toBe('closed')
    expect(hub.list()).toEqual([])
  })

  it('exec true completes on the next prompt without a second newline', async () => {
    const ask = queuedAsk(['123456'], ['1'])
    const hub = makeHub(ask, { execTimeoutMs: 200 })
    await hub.connect('b1')
    const result = await hub.exec({ alias: 'b1' }, 'true')
    expect(result.ok).toBe(true)
    expect(result.timedOut).toBe(false)
  })

  it('does not sweep a ready session while exec is in flight', async () => {
    let now = 10_000
    let buffer = '请输入短信验证码:'
    const io: SessionIo = {
      write(data: string) {
        if (data === '123456\n') {
          buffer += '\n[1] test-enapi  115.227.41.21\n[2] other  10.0.0.2\n请选择主机:'
        } else if (data === '1\n') {
          buffer += '\nme@web:~$ '
        }
      },
      readSince(offset: number) {
        return buffer.slice(offset)
      },
      close() {},
    }
    const ask = queuedAsk(['123456'], ['1'])
    const hub = makeHub(ask, {
      openIo: async () => io,
      now: () => now,
      idleMs: 40,
      waitSliceMs: 10,
      execTimeoutMs: 400,
    })
    await hub.connect('b1')
    const pending = hub.exec({ alias: 'b1' }, 'sleep', 300)
    now += 1_000
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(hub.list()).toHaveLength(1)
    buffer += '\nme@web:~$ '
    const result = await pending
    expect(result.ok).toBe(true)
  })

  it('advances readOffset on exec timeout so later read does not replay', async () => {
    const ask = queuedAsk(['123456'], ['1'])
    const hub = makeHub(ask, { execTimeoutMs: 80 })
    await hub.connect('b1')
    const result = await hub.exec({ alias: 'b1' }, 'hang', 80)
    expect(result.ok).toBe(false)
    expect(result.timedOut).toBe(true)
    expect(result.stdout).toContain('partial-output')
    const later = hub.read({ alias: 'b1' })
    expect(later.ok).toBe(true)
    expect(later.stdout).toBe('')
  })

  it('forwards connect abort signal to openIo', async () => {
    const seen: Array<AbortSignal | undefined> = []
    const ac = new AbortController()
    const hub = makeHub(queuedAsk(['123456'], ['1']), {
      openIo: async (_host, options) => {
        seen.push(options?.signal)
        return scriptedIo()
      },
    })
    const result = await hub.connect('b1', { signal: ac.signal })
    expect(result.ok).toBe(true)
    expect(seen).toEqual([ac.signal])
  })

  it('checks the key file exists before reset closes the live session', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
    const keyPath = join(dir, 'id')
    writeFileSync(keyPath, 'k')
    const store = new ConfigStore(join(dir, 'cfg.json'), () => 1)
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me', keyPath })
    const ask = queuedAsk(['123456'], ['1'])
    const hub = makeHub(ask, { store })
    const first = await hub.connect('b1')
    expect(first.ok).toBe(true)
    unlinkSync(keyPath)
    const reset = await hub.connect('b1', { reset: true })
    expect(reset.ok).toBe(false)
    expect(reset.error).toMatch(/private key not found/)
    expect(hub.list()).toHaveLength(1)
    expect(hub.list()[0]?.sessionId).toBe(first.sessionId)
  })
})
