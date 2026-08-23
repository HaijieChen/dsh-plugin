import { mkdtempSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Server, utils } from 'ssh2'
import { afterEach, describe, expect, it } from 'vitest'
import { openPtySession } from '../src/pty.ts'
import type { AskUser } from '../src/session.ts'
import { SessionHub } from '../src/session.ts'
import { ConfigStore } from '../src/store.ts'

const OWNER = 'owner-a'

const HOST_KEY = `-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW
QyNTUxOQAAACCyOMGts0WaAdug9NeXbGn2Jrt4wwiO64dumxV2a1IgKQAAAJBOfs+eTn7P
ngAAAAtzc2gtZWQyNTUxOQAAACCyOMGts0WaAdug9NeXbGn2Jrt4wwiO64dumxV2a1IgKQ
AAAEBgQKxJoToGE/Xi4UkYR+FXfin4jG8NTcZ13rJ4CDnCfLI4wa2zRZoB26D015dsafYm
u3jDCI7rh26bFXZrUiApAAAAB3Rlc3RpbmcBAgMEBQY=
-----END OPENSSH PRIVATE KEY-----
`

const MENU = '[1] test-enapi  115.227.41.21\n[2] other  10.0.0.2\n请选择主机:'
const PAGED_MENU_FIRST = [
  'GateShell',
  'Jump: Use ":{number}<Enter>" to jump to line {number}.',
  '  001: first  10.0.0.1:22  ssh  root',
  '  002: second 10.0.0.2:22  ssh  root',
  '3/3, name-asc',
].join('\n')
const PAGED_MENU_LAST = [
  '\u001b[H\u001b[J',
  '  003: third 10.0.0.3:22 ssh root',
  '3/3, name-asc',
].join('\n')

function queuedAsk(sms: string[]): AskUser & { smsCalls: number } {
  const smsQueue = [...sms]
  const ask = {
    smsCalls: 0,
    async sms() {
      ask.smsCalls++
      const next = smsQueue.shift()
      if (next === undefined) throw new Error('用户未提供验证码')
      return next
    },
  }
  return ask
}

function writeClientKey(): string {
  const dir = mkdtempSync(join(tmpdir(), 'sshx-bastion-'))
  const pair = utils.generateKeyPairSync('ed25519')
  const keyPath = join(dir, 'id_ed25519')
  writeFileSync(keyPath, pair.private)
  return keyPath
}

function startFakeBastion(
  mode: 'pty-sms' | 'keyboard-sms' | 'keyboard-password' | 'close-before-ready' | 'paged-menu',
): Promise<{ port: number; close: () => Promise<void> }> {
  const server = new Server({ hostKeys: [HOST_KEY] }, (client) => {
    client.on('authentication', (ctx) => {
      if (mode === 'close-before-ready') {
        client.end()
        return
      }
      if (mode === 'keyboard-password') {
        if (ctx.method !== 'keyboard-interactive') {
          ctx.reject(['keyboard-interactive'])
          return
        }
        ctx.prompt('Password:', () => {
          ctx.reject(['keyboard-interactive'])
        })
        return
      }
      if (mode === 'keyboard-sms') {
        if (ctx.method !== 'keyboard-interactive') {
          ctx.reject(['keyboard-interactive'])
          return
        }
        ctx.prompt('请输入短信验证码:', (answers) => {
          if (answers[0] === '123456') ctx.accept()
          else ctx.reject(['keyboard-interactive'])
        })
        return
      }
      if (ctx.method === 'publickey') {
        ctx.accept()
        return
      }
      ctx.reject(['publickey'])
    })
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept()
        session.on('pty', (acceptPty) => {
          acceptPty?.()
        })
        session.on('shell', (acceptShell) => {
          const stream = acceptShell()
          let incoming = ''
          let pageDowns = 0
          let phase: 'sms' | 'menu' | 'shell' = mode === 'pty-sms' ? 'sms' : 'menu'
          if (mode === 'pty-sms') stream.write('请输入短信验证码:')
          else if (mode === 'paged-menu') stream.write(PAGED_MENU_FIRST)
          else stream.write(MENU)
          stream.on('data', (chunk: Buffer | string) => {
            incoming += chunk.toString()
            if (mode === 'paged-menu' && incoming.includes('p')) {
              pageDowns++
              incoming = ''
              stream.write(PAGED_MENU_LAST)
              return
            }
            if (phase === 'sms' && /123456[\r\n]/.test(incoming)) {
              incoming = ''
              phase = 'menu'
              stream.write(MENU)
            } else if (phase === 'menu' && /(^|[\r\n])(?:1|test-enapi)[\r\n]/.test(incoming)) {
              incoming = ''
              phase = 'shell'
              stream.write('me@web:~$ ')
            } else if (phase === 'shell' && /whoami/.test(incoming)) {
              incoming = incoming.replace(/whoami[\r\n]*/g, '')
              stream.write('root\nme@web:~$ ')
            }
          })
        })
      })
    })
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      resolve({
        port,
        close: () =>
          new Promise((done, fail) => {
            server.close((err) => (err ? fail(err) : done()))
          }),
      })
    })
  })
}

describe('fake bastion', () => {
  const hubs: SessionHub[] = []
  const closers: Array<() => Promise<void>> = []

  afterEach(async () => {
    while (hubs.length > 0) hubs.pop()?.dispose()
    while (closers.length > 0) await closers.pop()?.()
  })

  it('connects with real PTY, asks SMS only, and exec whoami returns root', async () => {
    const bastion = await startFakeBastion('pty-sms')
    closers.push(bastion.close)
    const keyPath = writeClientKey()
    const store = new ConfigStore(join(mkdtempSync(join(tmpdir(), 'sshx-cfg-')), 'cfg.json'), () => 1)
    store.upsert({
      alias: 'b1',
      host: '127.0.0.1',
      port: bastion.port,
      user: 'me',
      keyPath,
    })
    const ask = queuedAsk(['123456'])
    const hub = new SessionHub({
      store,
      ask,
      openIo: (host) =>
        openPtySession(host, {
          onKeyboardInteractive: async (prompts) => [await ask.sms(prompts.join('\n'))],
        }),
      waitSliceMs: 50,
    })
    hubs.push(hub)

    const connected = await hub.connect(OWNER, 'b1', { target: '115.227.41.21' })
    expect(connected.ok).toBe(true)
    expect(connected.status).toBe('ready')
    expect(ask.smsCalls).toBe(1)

    const result = await hub.exec(OWNER, { alias: 'b1' }, 'whoami')
    expect(result.ok).toBe(true)
    expect(result.stdout).toContain('root')
  }, 20_000)

  it('collects a paged GateShell inventory over a real PTY', async () => {
    const bastion = await startFakeBastion('paged-menu')
    closers.push(bastion.close)
    const store = new ConfigStore(join(mkdtempSync(join(tmpdir(), 'sshx-cfg-')), 'cfg.json'), () => 1)
    store.upsert({
      alias: 'b1',
      host: '127.0.0.1',
      port: bastion.port,
      user: 'me',
      keyPath: writeClientKey(),
    })
    const hub = new SessionHub({
      store,
      ask: queuedAsk([]),
      openIo: (host) => openPtySession(host),
      waitSliceMs: 20,
      menuSettleMs: 40,
      execTimeoutMs: 2_000,
    })
    hubs.push(hub)

    const result = await hub.refreshInventory(OWNER, 'b1')

    expect(result).toEqual(expect.objectContaining({
      ok: true,
      kind: 'inventory-refreshed',
      inventoryMutated: true,
      session: expect.objectContaining({ status: 'awaiting-host' }),
      recovery: 'connect',
    }))
    expect('screen' in result).toBe(false)
    expect(store.find('b1')?.assets?.map((asset) => asset.ip).sort()).toEqual([
      '10.0.0.1',
      '10.0.0.2',
      '10.0.0.3',
    ])
  }, 10_000)

  it('keyboard-interactive SMS uses the same ask.sms as PTY text', async () => {
    const bastion = await startFakeBastion('keyboard-sms')
    closers.push(bastion.close)
    const keyPath = writeClientKey()
    const store = new ConfigStore(join(mkdtempSync(join(tmpdir(), 'sshx-cfg-')), 'cfg.json'), () => 1)
    store.upsert({
      alias: 'b1',
      host: '127.0.0.1',
      port: bastion.port,
      user: 'me',
      keyPath,
    })
    const ask = queuedAsk(['123456'])
    const hub = new SessionHub({
      store,
      ask,
      waitSliceMs: 50,
    })
    hubs.push(hub)

    const connected = await hub.connect(OWNER, 'b1', { target: '115.227.41.21' })
    expect(connected.ok).toBe(true)
    expect(connected.status).toBe('ready')
    expect(ask.smsCalls).toBe(1)

    const result = await hub.exec(OWNER, { alias: 'b1' }, 'whoami')
    expect(result.ok).toBe(true)
    expect(result.stdout).toContain('root')
  }, 20_000)

  it('rejects when the server closes before authentication completes', async () => {
    const bastion = await startFakeBastion('close-before-ready')
    closers.push(bastion.close)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(new Error('test timeout')), 1_500)
    const host = {
      alias: 'b1',
      host: '127.0.0.1',
      port: bastion.port,
      user: 'me',
      keyPath: writeClientKey(),
      createdAt: 1,
      updatedAt: 1,
    }

    try {
      await expect(openPtySession(host, { signal: controller.signal })).rejects.toThrow(/closed before ready/i)
    } finally {
      clearTimeout(timeout)
    }
  }, 5_000)

  it('rejects a non-SMS keyboard-interactive prompt without hanging', async () => {
    const bastion = await startFakeBastion('keyboard-password')
    closers.push(bastion.close)
    const host = {
      alias: 'b1',
      host: '127.0.0.1',
      port: bastion.port,
      user: 'me',
      keyPath: writeClientKey(),
      createdAt: 1,
      updatedAt: 1,
    }
    const started = Date.now()
    await expect(openPtySession(host)).rejects.toThrow(/keyboard-interactive/i)
    expect(Date.now() - started).toBeLessThan(3_000)
  }, 5_000)

  it('keyboard-interactive SMS honors connect abort and SMS timeout', async () => {
    const bastion = await startFakeBastion('keyboard-sms')
    closers.push(bastion.close)
    const keyPath = writeClientKey()
    const store = new ConfigStore(join(mkdtempSync(join(tmpdir(), 'sshx-cfg-')), 'cfg.json'), () => 1)
    store.upsert({
      alias: 'b1',
      host: '127.0.0.1',
      port: bastion.port,
      user: 'me',
      keyPath,
    })
    const hangingAsk: AskUser = {
      async sms(_detail, signal) {
        return new Promise((_resolve, reject) => {
          if (signal?.aborted) {
            reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'))
            return
          }
          signal?.addEventListener(
            'abort',
            () => {
              reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'))
            },
            { once: true },
          )
        })
      },
    }

    const aborted = new SessionHub({ store, ask: hangingAsk, waitSliceMs: 20 })
    hubs.push(aborted)
    const ac = new AbortController()
    const abortStarted = Date.now()
    const abortPending = aborted.connect(OWNER, 'b1', { signal: ac.signal })
    ac.abort()
    const abortResult = await abortPending
    expect(abortResult.ok).toBe(false)
    expect(Date.now() - abortStarted).toBeLessThan(3_000)

    const timed = new SessionHub({
      store,
      ask: hangingAsk,
      waitSliceMs: 20,
      smsTimeoutMs: 80,
    })
    hubs.push(timed)
    const timeoutStarted = Date.now()
    const timeoutResult = await timed.connect(OWNER, 'b1')
    expect(timeoutResult.ok).toBe(false)
    expect(Date.now() - timeoutStarted).toBeLessThan(3_000)
  }, 8_000)

  it('keyboard-interactive SMS can wait past ssh2 readyTimeout', async () => {
    const bastion = await startFakeBastion('keyboard-sms')
    closers.push(bastion.close)
    const keyPath = writeClientKey()
    const store = new ConfigStore(join(mkdtempSync(join(tmpdir(), 'sshx-cfg-')), 'cfg.json'), () => 1)
    store.upsert({
      alias: 'b1',
      host: '127.0.0.1',
      port: bastion.port,
      user: 'me',
      keyPath,
    })
    const ask: AskUser = {
      async sms() {
        await new Promise((resolve) => setTimeout(resolve, 16_000))
        return '123456'
      },
    }
    const hub = new SessionHub({
      store,
      ask,
      waitSliceMs: 50,
      smsTimeoutMs: 20_000,
    })
    hubs.push(hub)

    const connected = await hub.connect(OWNER, 'b1', { target: '115.227.41.21' })
    expect(connected.ok).toBe(true)
    expect(connected.status).toBe('ready')
    expect(connected.error ?? '').not.toMatch(/timed out|timeout/i)
  }, 40_000)

  it('silent TCP host fails around 15s even with an SMS hook installed', async () => {
    const { createServer } = await import('node:net')
    const sockets: Array<{ destroy: () => void }> = []
    const server = createServer((socket) => {
      sockets.push(socket)
      socket.pause()
    })
    closers.push(
      () =>
        new Promise((done, fail) => {
          for (const socket of sockets) socket.destroy()
          server.close((err) => (err ? fail(err) : done()))
        }),
    )
    const port = await new Promise<number>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        resolve((server.address() as AddressInfo).port)
      })
    })
    const host = {
      alias: 'b1',
      host: '127.0.0.1',
      port,
      user: 'me',
      keyPath: writeClientKey(),
      createdAt: 1,
      updatedAt: 1,
    }
    const started = Date.now()
    await expect(
      openPtySession(host, {
        onKeyboardInteractive: async () => ['123456'],
        smsTimeoutMs: 180_000,
      }),
    ).rejects.toThrow()
    const elapsed = Date.now() - started
    expect(elapsed).toBeGreaterThan(8_000)
    expect(elapsed).toBeLessThan(25_000)
  }, 30_000)
})
