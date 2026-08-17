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

const HOST_KEY = `-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW
QyNTUxOQAAACCyOMGts0WaAdug9NeXbGn2Jrt4wwiO64dumxV2a1IgKQAAAJBOfs+eTn7P
ngAAAAtzc2gtZWQyNTUxOQAAACCyOMGts0WaAdug9NeXbGn2Jrt4wwiO64dumxV2a1IgKQ
AAAEBgQKxJoToGE/Xi4UkYR+FXfin4jG8NTcZ13rJ4CDnCfLI4wa2zRZoB26D015dsafYm
u3jDCI7rh26bFXZrUiApAAAAB3Rlc3RpbmcBAgMEBQY=
-----END OPENSSH PRIVATE KEY-----
`

const MENU = '[1] test-enapi  115.227.41.21\n[2] other  10.0.0.2\n请选择主机:'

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

function writeClientKey(): string {
  const dir = mkdtempSync(join(tmpdir(), 'sshx-bastion-'))
  const pair = utils.generateKeyPairSync('ed25519')
  const keyPath = join(dir, 'id_ed25519')
  writeFileSync(keyPath, pair.private)
  return keyPath
}

function startFakeBastion(mode: 'pty-sms' | 'keyboard-sms'): Promise<{ port: number; close: () => Promise<void> }> {
  const server = new Server({ hostKeys: [HOST_KEY] }, (client) => {
    client.on('authentication', (ctx) => {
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
          let phase: 'sms' | 'menu' | 'shell' = mode === 'pty-sms' ? 'sms' : 'menu'
          if (mode === 'pty-sms') stream.write('请输入短信验证码:')
          else stream.write(MENU)
          stream.on('data', (chunk: Buffer | string) => {
            incoming += chunk.toString()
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

  it('connects with real PTY, asks SMS then host, and exec whoami returns root', async () => {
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
    const ask = queuedAsk(['123456'], ['1'])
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

    const connected = await hub.connect('b1')
    expect(connected.ok).toBe(true)
    expect(connected.status).toBe('ready')
    expect(ask.smsCalls).toBe(1)
    expect(ask.hostCalls).toBe(1)

    const result = await hub.exec({ alias: 'b1' }, 'whoami')
    expect(result.ok).toBe(true)
    expect(result.stdout).toContain('root')
  }, 20_000)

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
    const ask = queuedAsk(['123456'], ['1'])
    const hub = new SessionHub({
      store,
      ask,
      waitSliceMs: 50,
    })
    hubs.push(hub)

    const connected = await hub.connect('b1')
    expect(connected.ok).toBe(true)
    expect(connected.status).toBe('ready')
    expect(ask.smsCalls).toBe(1)
    expect(ask.hostCalls).toBe(1)

    const result = await hub.exec({ alias: 'b1' }, 'whoami')
    expect(result.ok).toBe(true)
    expect(result.stdout).toContain('root')
  }, 20_000)
})
