import { mkdtempSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfigStore } from '../src/store.ts'
import type { AskUser, SessionIo } from '../src/session.ts'
import { SessionHub } from '../src/session.ts'

const OWNER = 'owner-a'

function scriptedIo(): SessionIo {
  let buffer = '请输入短信验证码:'
  return {
    write(data: string) {
      if (data === '123456\n') {
        buffer += '\n[1] test-enapi  115.227.41.21\n[2] other  10.0.0.2\n请选择主机:'
      } else if (data === '1\n' || data === '2\n' || data === 'test-enapi\n' || data === 'other\n') {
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

function assetMenuIo(): SessionIo {
  let buffer = '请输入短信验证码:'
  return {
    write(data: string) {
      if (data === '123456\n') {
        buffer += '\n[1] app-test32.1  10.20.32.1\n请选择主机:'
      } else if (data === '1\n') {
        buffer += '\nme@web:~$ '
      }
    },
    readSince(offset: number) { return buffer.slice(offset) },
    close() {},
  }
}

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

function tempStore(): ConfigStore {
  const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
  const keyPath = join(dir, 'id')
  writeFileSync(keyPath, 'k')
  const store = new ConfigStore(join(dir, 'cfg.json'), () => 1)
  store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me', keyPath })
  store.setDefaultTarget('b1', 'test-enapi')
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
      waitSliceMs: 5,
      menuSettleMs: 20,
      ...extra,
    })
    hubs.push(hub)
    return hub
  }

  it('connect without an Agent target ignores the sidebar default', async () => {
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask)
    const result = await hub.connect(OWNER, 'b1')
    expect(result.ok).toBe(false)
    expect(result.status).toBe('awaiting-host')
    expect(result.error).toBe('target is required')
    expect(ask.smsCalls).toBe(1)
  })

  it('isolates ready sessions and session ids by owner', async () => {
    const ask = queuedAsk(['123456', '123456'])
    const hub = makeHub(ask)

    const [first, second] = await Promise.all([
      hub.connect('owner-a', 'b1', { target: 'test-enapi' }),
      hub.connect('owner-b', 'b1', { target: 'other' }),
    ])

    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(first.sessionId).not.toBe(second.sessionId)
    expect((await hub.connect('owner-a', 'b1')).sessionId).toBe(first.sessionId)
    const crossExec = await hub.exec('owner-b', { sessionId: first.sessionId }, 'whoami')
    expect(crossExec.ok).toBe(false)
    expect(crossExec.error).toMatch(/session not found/)
    const crossSend = await hub.send('owner-b', { sessionId: first.sessionId }, 'x')
    const crossRead = await hub.read('owner-b', { sessionId: first.sessionId })
    expect(crossSend.error).toMatch(/session not found/)
    expect(crossRead.error).toMatch(/session not found/)
    expect(hub.close('owner-b', { sessionId: first.sessionId }).closed).toBe(0)
    expect(hub.list('owner-b')).not.toContainEqual(expect.objectContaining({ sessionId: first.sessionId }))
    expect(hub.list('owner-a')).toContainEqual(expect.objectContaining({ sessionId: first.sessionId }))
    expect(hub.close('owner-a', {}).closed).toBe(1)
    expect(hub.list('owner-a')).toEqual([])
    expect(hub.list('owner-b')).toContainEqual(expect.objectContaining({ sessionId: second.sessionId }))
  })

  it('locks one alias per owner instead of globally', async () => {
    let releaseOwnerA!: (code: string) => void
    let markOwnerAStarted!: () => void
    const ownerAStarted = new Promise<void>((resolve) => { markOwnerAStarted = resolve })
    const ownerAPending = new Promise<string>((resolve) => { releaseOwnerA = resolve })
    const hub = makeHub(queuedAsk([]))
    const first = hub.connect('owner-a', 'b1', {
      target: 'test-enapi',
      ask: {
        async sms() {
          markOwnerAStarted()
          return ownerAPending
        },
      },
    })
    await ownerAStarted

    const otherOwner = await hub.connect('owner-b', 'b1', {
      target: 'other',
      ask: queuedAsk(['123456']),
    })
    const sameOwner = await hub.connect('owner-a', 'b1', { target: 'test-enapi' })

    expect(otherOwner.ok).toBe(true)
    expect(sameOwner.ok).toBe(false)
    expect(sameOwner.error).toMatch(/busy/i)
    releaseOwnerA('123456')
    expect((await first).ok).toBe(true)
  })

  it('persists parsed menu assets on the bastion host', async () => {
    const store = tempStore()
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask, { store })
    await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(store.find('b1')?.assets?.map((asset) => asset.name)).toContain('test-enapi')
  })

  it('logs in as user@ip when the Agent target is a known asset', async () => {
    const store = tempStore()
    const token = store.beginInventoryRefresh('b1')!
    store.commitInventory(token, [{ name: 'app-test32.1', ip: '10.20.32.1' }], { complete: true })
    store.setDefaultTarget('b1', '10.20.32.1')
    let seenUser = ''
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask, {
      store,
      openIo: async (host) => {
        seenUser = host.user
        let buffer = '请输入短信验证码:'
        return {
          write(data: string) {
            if (data === '123456\n') buffer += '\nme@web:~$ '
          },
          readSince(offset: number) {
            return buffer.slice(offset)
          },
          close() {},
        }
      },
    })
    const result = await hub.connect(OWNER, 'b1', { target: '10.20.32.1' })
    expect(seenUser).toBe('me@10.20.32.1')
    expect(result.ok).toBe(true)
    expect(result.status).toBe('ready')
  })

  it('fails closed before opening a PTY for a legacy pre-suffixed username', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
    const keyPath = join(dir, 'id')
    const configPath = join(dir, 'cfg.json')
    writeFileSync(keyPath, 'k')
    writeFileSync(configPath, JSON.stringify({
      version: 1,
      hosts: [{
        alias: 'b1',
        host: 'bastion.example',
        port: 60022,
        user: 'me@10.20.32.1',
        keyPath,
        createdAt: 1,
        updatedAt: 1,
      }],
    }))
    let opens = 0
    const hub = makeHub(queuedAsk([]), {
      store: new ConfigStore(configPath, () => 1),
      openIo: async () => { opens++; return scriptedIo() },
    })

    const result = await hub.connect(OWNER, 'b1', { target: '10.20.32.1' })

    expect(result).toMatchObject({ ok: false, status: 'closed' })
    expect(result.error).toContain('SSH user must not contain @')
    expect(opens).toBe(0)
  })

  it('does not direct-login from an observed mapping', async () => {
    const store = tempStore()
    store.saveAssets('b1', [{ name: 'app-test32.1', ip: '10.20.32.1' }])
    let seenUser = ''
    const hub = makeHub(queuedAsk(['123456']), {
      store,
      openIo: async (host) => {
        seenUser = host.user
        return assetMenuIo()
      },
    })

    const result = await hub.connect(OWNER, 'b1', { target: '10.20.32.1' })

    expect(seenUser).toBe('me')
    expect(result.ok).toBe(true)
  })

  it('does not direct-login from an expired authoritative mapping', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
    const keyPath = join(dir, 'id')
    writeFileSync(keyPath, 'k')
    let now = 1
    const store = new ConfigStore(join(dir, 'cfg.json'), () => now)
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me', keyPath })
    const token = store.beginInventoryRefresh('b1')!
    store.commitInventory(token, [{ name: 'app-test32.1', ip: '10.20.32.1' }], { complete: true })
    now = 1_001
    let seenUser = ''
    const hub = makeHub(queuedAsk(['123456']), {
      store,
      inventoryTtlMs: 1_000,
      openIo: async (host) => {
        seenUser = host.user
        return assetMenuIo()
      },
    })

    const result = await hub.connect(OWNER, 'b1', { target: '10.20.32.1' })

    expect(seenUser).toBe('me')
    expect(result.ok).toBe(true)
  })

  it('falls back to the bastion user when user@ip auth fails before MFA', async () => {
    const store = tempStore()
    const token = store.beginInventoryRefresh('b1')!
    store.commitInventory(token, [{ name: 'app-test32.1', ip: '10.20.32.1' }], { complete: true })
    store.setDefaultTarget('b1', '10.20.32.1')
    const seenUsers: string[] = []
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask, {
      store,
      openIo: async (host) => {
        seenUsers.push(host.user)
        if (host.user.includes('@')) throw new Error('remote closed before authentication')
        let buffer = '请输入短信验证码:'
        return {
          write(data: string) {
            if (data === '123456\n') buffer += '\n[1] app-test32.1  10.20.32.1\n请选择主机:'
            if (data === '1\n') buffer += '\nme@web:~$ '
          },
          readSince(offset: number) { return buffer.slice(offset) },
          close() {},
        }
      },
    })

    const result = await hub.connect(OWNER, 'b1', { target: '10.20.32.1' })

    expect(seenUsers).toEqual(['me@10.20.32.1', 'me'])
    expect(result.ok).toBe(true)
    expect(result.status).toBe('ready')
    expect(result.target).toBe('app-test32.1')
    expect(ask.smsCalls).toBe(1)
  })

  it('paces a GateShell jump command and submits it with carriage return', async () => {
    const writes: string[] = []
    let buffer = [
      'Jump: Use ":{number}<Enter>" to jump to line {number}.',
      '  024: launch-advisor-20250731-app-test32.1  10.20.32.1:22  ssh  root',
    ].join('\n')
    const io: SessionIo = {
      write(data) {
        writes.push(data)
        if (data === '\r') buffer += '\nroot@web:~# '
      },
      readSince(offset) { return buffer.slice(offset) },
      close() {},
    }
    const hub = makeHub(queuedAsk([]), {
      openIo: async () => io,
      handshakeTimeoutMs: 300,
      waitSliceMs: 5,
    })

    const result = await hub.connect(OWNER, 'b1', { target: '10.20.32.1' })

    expect(writes).toEqual([':', '2', '4', '\r'])
    expect(result.ok).toBe(true)
    expect(result.status).toBe('ready')
  })

  it('activates a GateShell row once after the jump redraws the menu', async () => {
    const writes: string[] = []
    let enters = 0
    let buffer = [
      'Jump: Use ":{number}<Enter>" to jump to line {number}.',
      '  024: launch-advisor-20250731-app-test32.1  10.20.32.1:22  ssh  root',
    ].join('\n')
    const io: SessionIo = {
      write(data) {
        writes.push(data)
        if (data !== '\r') return
        enters++
        if (enters === 1) {
          buffer += '\nJump: Use ":{number}<Enter>" to jump to line {number}.\n'
            + '  024: launch-advisor-20250731-app-test32.1  10.20.32.1:22  ssh  root'
        } else if (enters === 2) {
          buffer += '\nroot@web:~# '
        }
      },
      readSince(offset) { return buffer.slice(offset) },
      close() {},
    }
    const hub = makeHub(queuedAsk([]), {
      openIo: async () => io,
      handshakeTimeoutMs: 300,
      execTimeoutMs: 500,
      waitSliceMs: 5,
    })

    const result = await hub.connect(OWNER, 'b1', { target: '10.20.32.1' })

    expect(writes).toEqual([':', '2', '4', '\r', '\r'])
    expect(result.ok).toBe(true)
    expect(result.status).toBe('ready')
  })

  it('waits for a target row that arrives after the first menu rows', async () => {
    const writes: string[] = []
    const ask = queuedAsk([])
    let enters = 0
    let buffer = [
      'Jump: Use ":{number}<Enter>" to jump to line {number}.',
      '  001: app-hk  172.31.188.0:22  ssh  root',
      '  002: bigdata-qdrant  10.10.46.22:22  ssh  root',
    ].join('\n')
    setTimeout(() => {
      buffer += '\n  024: launch-advisor-20250731-app-test32.1  10.20.32.1:22  ssh  root'
    }, 15)
    const io: SessionIo = {
      write(data) {
        writes.push(data)
        if (data !== '\r') return
        enters++
        if (enters === 1) {
          buffer += '\n  024: launch-advisor-20250731-app-test32.1  10.20.32.1:22  ssh  root'
        } else if (enters === 2) {
          buffer += '\nroot@web:~# '
        }
      },
      readSince(offset) { return buffer.slice(offset) },
      close() {},
    }
    const hub = makeHub(ask, {
      openIo: async () => io,
      handshakeTimeoutMs: 300,
      execTimeoutMs: 500,
      menuSettleMs: 40,
      waitSliceMs: 5,
    })

    const result = await hub.connect(OWNER, 'b1', { target: '10.20.32.1' })

    expect(writes).toEqual([':', '2', '4', '\r', '\r'])
    expect(result.ok).toBe(true)
    expect(result.status).toBe('ready')
    expect(result.target).toContain('app-test32.1')
  })

  it('collects every GateShell page and challenges final convergence for discovery', async () => {
    const writes: string[] = []
    const readOffsets: number[] = []
    let pageDowns = 0
    let buffer = [
      'GateShell',
      'Jump: Use ":{number}<Enter>" to jump to line {number}.',
      '  001: first  10.0.0.1:22  ssh  root',
      '  002: second 10.0.0.2:22  ssh  root',
      '3/3, name-asc',
    ].join('\n')
    const finalPage = [
      '\u001b[H\u001b[J',
      '  003: third 10.0.0.3:22 ssh root',
      '3/3, name-asc',
    ].join('\n')
    const io: SessionIo = {
      write(data) {
        writes.push(data)
        if (data !== 'p') return
        pageDowns++
        buffer += finalPage
      },
      readSince(offset) { readOffsets.push(offset); return buffer.slice(offset) },
      close() {},
    }
    const store = tempStore()
    const hub = makeHub(queuedAsk([]), {
      store,
      openIo: async () => io,
      execTimeoutMs: 500,
      menuSettleMs: 20,
      waitSliceMs: 5,
    })

    const result = await hub.refreshInventory(OWNER, 'b1')

    expect(result).toEqual(expect.objectContaining({
      ok: true,
      kind: 'inventory-refreshed',
      alias: 'b1',
      inventoryMutated: true,
      resetPerformed: false,
      session: { sessionId: 's1', status: 'awaiting-host' },
      inventory: { revision: 1, generation: 1, committedAt: 1 },
      recovery: 'connect',
    }))
    expect('screen' in result).toBe(false)
    expect(writes).toEqual(['p', 'p'])
    expect(pageDowns).toBe(2)
    expect(Math.max(...readOffsets)).toBeGreaterThan(0)
    expect(store.find('b1')?.assets).toEqual([
      { name: 'first', ip: '10.0.0.1', provenance: 'discovered' },
      { name: 'second', ip: '10.0.0.2', provenance: 'discovered' },
      { name: 'third', ip: '10.0.0.3', provenance: 'discovered' },
    ])
  })

  it('uses a discovery deadline independent from the shorter command timeout', async () => {
    let page = 1
    let buffer = [
      'GateShell',
      'Jump: Use ":{number}<Enter>" to jump to line {number}.',
      '  001: first 10.0.0.1:22 ssh root',
      '3/3, name-asc',
    ].join('\n')
    const io: SessionIo = {
      write(data) {
        if (data !== 'p') return
        page++
        const current = Math.min(page, 3)
        buffer += `\u001b[H\u001b[J  ${String(current).padStart(3, '0')}: host-${current} 10.0.0.${current}:22 ssh root\n3/3, name-asc`
      },
      readSince(offset) { return buffer.slice(offset) },
      close() {},
    }
    const hub = makeHub(queuedAsk([]), {
      openIo: async () => io,
      execTimeoutMs: 40,
      discoveryTimeoutMs: 500,
      menuSettleMs: 20,
      waitSliceMs: 5,
    })

    const result = await hub.refreshInventory(OWNER, 'b1')

    expect(result).toMatchObject({ ok: true, kind: 'inventory-refreshed' })
    expect(page).toBe(4)
  })

  it('reuses the refreshed awaiting-host PTY without a second SMS', async () => {
    let buffer = '请输入短信验证码:'
    let opens = 0
    let pageDowns = 0
    let enters = 0
    const io: SessionIo = {
      write(data) {
        if (data === '123456\n') {
          buffer += [
            '\nGateShell',
            'Jump: Use ":{number}<Enter>" to jump to line {number}.',
            '  001: first 10.0.0.1:22 ssh root',
            '  002: second 10.0.0.2:22 ssh root',
            '2/2, name-asc',
          ].join('\n')
        } else if (data === 'p') {
          pageDowns++
          buffer += '\u001b[H\u001b[J  002: second 10.0.0.2:22 ssh root\n2/2, name-asc'
        } else if (data === '\r') {
          enters++
          buffer += enters === 1
            ? '\n  002: second 10.0.0.2:22 ssh root\n2/2, name-asc'
            : '\nroot@second:~# '
        }
      },
      readSince(offset) { return buffer.slice(offset) },
      close() {},
    }
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask, {
      openIo: async () => { opens++; return io },
      execTimeoutMs: 500,
      menuSettleMs: 20,
      waitSliceMs: 5,
    })

    const refreshed = await hub.refreshInventory(OWNER, 'b1')
    const connected = await hub.connect(OWNER, 'b1', { target: '10.0.0.2' })

    expect(refreshed.ok).toBe(true)
    expect(connected).toEqual(expect.objectContaining({
      ok: true,
      sessionId: refreshed.session?.sessionId,
      status: 'ready',
      target: 'second',
    }))
    expect(ask.smsCalls).toBe(1)
    expect(opens).toBe(1)
    expect(pageDowns).toBe(1)
  })

  it('rejects conflicting GateShell rows without persisting a partial discovery', async () => {
    let pageDowns = 0
    let buffer = [
      'GateShell',
      'Jump: Use ":{number}<Enter>" to jump to line {number}.',
      '  001: first 10.0.0.1:22 ssh root',
      '2/2, name-asc',
    ].join('\n')
    const io: SessionIo = {
      write(data) {
        if (data !== 'p') return
        pageDowns++
        buffer += pageDowns === 1
          ? '\u001b[H\u001b[J  002: second 10.0.0.2:22 ssh root\n2/2, name-asc'
          : '\u001b[H\u001b[J  002: changed 10.0.0.9:22 ssh root\n2/2, name-asc'
      },
      readSince(offset) { return buffer.slice(offset) },
      close() {},
    }
    const store = tempStore()
    const hub = makeHub(queuedAsk([]), {
      store,
      openIo: async () => io,
      execTimeoutMs: 500,
      menuSettleMs: 20,
      waitSliceMs: 5,
    })

    const result = await hub.refreshInventory(OWNER, 'b1')

    expect(result).toEqual({
      ok: false,
      kind: 'refresh-failed',
      alias: 'b1',
      inventoryMutated: false,
      resetPerformed: false,
      recovery: 'retry-refresh',
      errorCode: 'incomplete',
    })
    expect('screen' in result).toBe(false)
    expect(pageDowns).toBe(2)
    expect(hub.list(OWNER)).toEqual([])
    expect(store.find('b1')?.assets).toBeUndefined()
  })

  it('rejects GateShell status mutation and preserves committed authority', async () => {
    let pageDowns = 0
    let buffer = [
      'GateShell',
      'Jump: Use ":{number}<Enter>" to jump to line {number}.',
      '  001: first 10.0.0.1:22 ssh root',
      '2/2, name-asc',
    ].join('\n')
    const io: SessionIo = {
      write(data) {
        if (data !== 'p') return
        pageDowns++
        buffer += '\u001b[H\u001b[J  002: second 10.0.0.2:22 ssh root\n2/3, name-desc'
      },
      readSince(offset) { return buffer.slice(offset) },
      close() {},
    }
    const store = tempStore()
    const baseline = store.beginInventoryRefresh('b1')!
    store.commitInventory(baseline, [{ name: 'kept', ip: '10.0.0.9' }], { complete: true })
    const hub = makeHub(queuedAsk([]), {
      store,
      openIo: async () => io,
      execTimeoutMs: 500,
      menuSettleMs: 20,
      waitSliceMs: 5,
    })

    const result = await hub.refreshInventory(OWNER, 'b1')

    expect(result).toMatchObject({ ok: false, errorCode: 'incomplete', inventoryMutated: false })
    expect(pageDowns).toBe(1)
    expect(store.find('b1')?.assets).toEqual([
      { name: 'kept', ip: '10.0.0.9', provenance: 'discovered' },
    ])
    expect(store.find('b1')?.inventory).toMatchObject({ revision: 1, committedAt: 1 })
  })

  it('fails closed after one no-progress GateShell page', async () => {
    let pageDowns = 0
    let buffer = [
      'GateShell',
      'Jump: Use ":{number}<Enter>" to jump to line {number}.',
      '  001: first 10.0.0.1:22 ssh root',
      '2/2, name-asc',
    ].join('\n')
    const io: SessionIo = {
      write(data) {
        if (data !== 'p') return
        pageDowns++
        buffer += '\u001b[H\u001b[J  001: first 10.0.0.1:22 ssh root\n2/2, name-asc'
      },
      readSince(offset) { return buffer.slice(offset) },
      close() {},
    }
    const store = tempStore()
    const hub = makeHub(queuedAsk([]), {
      store,
      openIo: async () => io,
      execTimeoutMs: 500,
      menuSettleMs: 20,
      waitSliceMs: 5,
    })

    const result = await hub.refreshInventory(OWNER, 'b1')

    expect(result).toMatchObject({ ok: false, errorCode: 'incomplete', inventoryMutated: false })
    expect(result).not.toHaveProperty('session')
    expect(pageDowns).toBe(1)
    expect(hub.list(OWNER)).toEqual([])
    expect(store.find('b1')?.assets).toBeUndefined()
  })

  it('retries failed pagination from a newly opened first page', async () => {
    let opens = 0
    const makeIo = (complete: boolean): SessionIo => {
      let buffer = [
        'GateShell',
        'Jump: Use ":{number}<Enter>" to jump to line {number}.',
        '  001: first 10.0.0.1:22 ssh root',
        complete ? '1/1, name-asc' : '1/2, name-asc',
      ].join('\n')
      return {
        write(data) {
          if (data !== 'p') return
          buffer += complete
            ? '\u001b[H\u001b[J  001: first 10.0.0.1:22 ssh root\n1/1, name-asc'
            : '\u001b[H\u001b[J  001: first 10.0.0.1:22 ssh root\n1/2, name-asc'
        },
        readSince(offset) { return buffer.slice(offset) },
        close() {},
      }
    }
    const store = tempStore()
    const hub = makeHub(queuedAsk([]), {
      store,
      openIo: async () => makeIo(++opens > 1),
      execTimeoutMs: 500,
      menuSettleMs: 20,
      waitSliceMs: 5,
    })

    const failed = await hub.refreshInventory(OWNER, 'b1')
    const retried = await hub.refreshInventory(OWNER, 'b1')

    expect(failed).toMatchObject({ ok: false, recovery: 'retry-refresh' })
    expect(retried).toMatchObject({ ok: true, kind: 'inventory-refreshed' })
    expect(opens).toBe(2)
  })

  it('enforces the four-MiB discovery transcript budget before paging', async () => {
    let pageDowns = 0
    const buffer = [
      'x'.repeat(4 * 1024 * 1024),
      'GateShell',
      'Jump: Use ":{number}<Enter>" to jump to line {number}.',
      '  001: first 10.0.0.1:22 ssh root',
      '1/1, name-asc',
    ].join('\n')
    const io: SessionIo = {
      write(data) { if (data === 'p') pageDowns++ },
      readSince(offset) { return buffer.slice(offset) },
      close() {},
    }
    const store = tempStore()
    const hub = makeHub(queuedAsk([]), { store, openIo: async () => io })

    const result = await hub.refreshInventory(OWNER, 'b1')

    expect(result).toMatchObject({ ok: false, errorCode: 'incomplete', inventoryMutated: false })
    expect(pageDowns).toBe(0)
    expect(store.find('b1')?.assets).toBeUndefined()
  })

  it('stops at the 512-page discovery ceiling without committing partial rows', async () => {
    let pageDowns = 0
    let buffer = [
      'GateShell',
      'Jump: Use ":{number}<Enter>" to jump to line {number}.',
      '  001: host-1 10.0.0.1:22 ssh root',
      '1/514, name-asc',
    ].join('\n')
    const io: SessionIo = {
      write(data) {
        if (data !== 'p') return
        pageDowns++
        const index = pageDowns + 1
        const thirdOctet = Math.floor(index / 250)
        const fourthOctet = (index % 250) + 1
        buffer += `\u001b[H\u001b[J  ${String(index).padStart(3, '0')}: host-${index} 10.0.${thirdOctet}.${fourthOctet}:22 ssh root\n${index}/514, name-asc`
      },
      readSince(offset) { return buffer.slice(offset) },
      close() {},
    }
    const store = tempStore()
    const hub = makeHub(queuedAsk([]), {
      store,
      openIo: async () => io,
      execTimeoutMs: 5_000,
      menuSettleMs: 0,
      waitSliceMs: 0,
    })

    const result = await hub.refreshInventory(OWNER, 'b1')

    expect(result).toMatchObject({ ok: false, errorCode: 'incomplete', inventoryMutated: false })
    expect(pageDowns).toBe(512)
    expect(store.find('b1')?.assets).toBeUndefined()
  }, 10_000)

  it('returns a typed failure without opening a PTY when refresh generation persistence fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
    const keyPath = join(dir, 'id')
    writeFileSync(keyPath, 'k')
    class FailingStore extends ConfigStore {
      override beginInventoryRefresh(): never { throw new Error('secret storage path') }
    }
    const store = new FailingStore(join(dir, 'cfg.json'), () => 1)
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me', keyPath })
    let opens = 0
    const hub = makeHub(queuedAsk([]), {
      store,
      openIo: async () => { opens++; return scriptedIo() },
    })

    const result = await hub.refreshInventory(OWNER, 'b1')

    expect(result).toEqual({
      ok: false,
      kind: 'refresh-failed',
      alias: 'b1',
      inventoryMutated: false,
      resetPerformed: false,
      recovery: 'retry-refresh',
      errorCode: 'persistence-failed',
    })
    expect(JSON.stringify(result)).not.toContain('secret storage path')
    expect(opens).toBe(0)
  })

  it('does not send another pager command after leaving the GateShell menu', async () => {
    const writes: string[] = []
    let buffer = [
      'GateShell',
      'Jump: Use ":{number}<Enter>" to jump to line {number}.',
      '  001: first 10.0.0.1:22 ssh root',
      '2/2, name-asc',
    ].join('\n')
    const io: SessionIo = {
      write(data) {
        writes.push(data)
        if (data === 'p') buffer += '\u001b[H\u001b[Jroot@host:~# '
      },
      readSince(offset) { return buffer.slice(offset) },
      close() {},
    }
    const store = tempStore()
    const hub = makeHub(queuedAsk([]), {
      store,
      openIo: async () => io,
      execTimeoutMs: 500,
      menuSettleMs: 20,
      waitSliceMs: 5,
    })

    const result = await hub.connect(OWNER, 'b1', { discover: true })

    expect(result.inventoryComplete).toBe(false)
    expect(writes).toEqual(['p'])
    expect(store.find('b1')?.assets).toBeUndefined()
  })

  it('keeps an unmatched target for the agent without selecting a row', async () => {
    const writes: string[] = []
    const ask = queuedAsk([])
    let screen = '[1] app-hk  172.31.188.0\n[2] bigdata-qdrant  10.10.46.22'
    const io: SessionIo = {
      write(data) {
        writes.push(data)
        if (data === '2\n') screen += '\nroot@bigdata:~# '
      },
      readSince(offset) {
        return screen.slice(offset)
      },
      close() {},
    }
    const hub = makeHub(ask, { openIo: async () => io, menuSettleMs: 20, waitSliceMs: 5 })

    const result = await hub.connect(OWNER, 'b1', { target: '10.99.99.99' })

    expect(result.ok).toBe(false)
    expect(result.status).toBe('awaiting-host')
    expect(result.error).toBe('target not found: 10.99.99.99')
    expect(writes).toEqual([])

    const resumed = await hub.connect(OWNER, 'b1', { target: '10.10.46.22' })
    expect(resumed.ok).toBe(true)
    expect(resumed.status).toBe('ready')
    expect(resumed.target).toBe('bigdata-qdrant')
    expect(writes).toEqual(['2\n'])
  })

  it('raw discovery keeps the bastion user without mutating authoritative inventory', async () => {
    const store = tempStore()
    const token = store.beginInventoryRefresh('b1')!
    store.commitInventory(token, [{ name: 'app-test32.1', ip: '10.20.32.1' }], { complete: true })
    store.setDefaultTarget('b1', '10.20.32.1')
    let seenUser = ''
    const hub = makeHub(queuedAsk(['123456']), {
      store,
      openIo: async (host) => {
        seenUser = host.user
        return scriptedIo()
      },
    })
    await hub.connect(OWNER, 'b1', { discover: true })
    expect(seenUser).toBe('me')
    expect(store.find('b1')?.assets?.map((asset) => asset.name)).toEqual(['app-test32.1'])
    expect(store.find('b1')?.inventory?.revision).toBe(1)
  })

  it('keeps the session on handshake timeout when the screen is not empty', async () => {
    const io: SessionIo = {
      write() {},
      readSince() { return 'welcome to bastion' },
      close() {},
    }
    const hub = makeHub(queuedAsk(['123456']), {
      handshakeTimeoutMs: 80,
      openIo: async () => io,
    })
    const result = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(result.ok).toBe(false)
    expect(result.status).toBe('awaiting-host')
    expect(result.screen).toContain('welcome to bastion')
    expect(hub.list(OWNER)).toHaveLength(1)
  })

  it('connect with unique IP target asks SMS only and auto-selects', async () => {
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask)
    const result = await hub.connect(OWNER, 'b1', { target: '115.227.41.21' })
    expect(result.ok).toBe(true)
    expect(result.status).toBe('ready')
    expect(result.target).toBe('test-enapi')
    expect(ask.smsCalls).toBe(1)
  })

  it('classifies an expired SMS prompt as timed-out rather than cancelled', async () => {
    const ask: AskUser = {
      async sms(_detail, signal) {
        await new Promise<void>((_resolve, reject) => {
          if (signal?.aborted) return reject(new Error('aborted'))
          signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        })
        return ''
      },
    }
    const hub = makeHub(ask, { smsTimeoutMs: 5 })

    const result = await hub.refreshInventory(OWNER, 'b1')

    expect(result).toMatchObject({
      ok: false,
      kind: 'refresh-failed',
      errorCode: 'timed-out',
    })
  })

  it('classifies an outer timeout signal as timed-out rather than cancelled', async () => {
    const hub = makeHub(queuedAsk([]), {
      openIo: async (_host, options) => await new Promise<SessionIo>((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      }),
    })

    const result = await hub.refreshInventory(OWNER, 'b1', { signal: AbortSignal.timeout(5) })

    expect(result).toMatchObject({
      ok: false,
      kind: 'refresh-failed',
      errorCode: 'timed-out',
    })
  })

  it('SMS cancellation returns a secret-free refresh failure and preserves authority', async () => {
    const store = tempStore()
    const baseline = store.beginInventoryRefresh('b1')!
    store.commitInventory(baseline, [{ name: 'kept', ip: '10.0.0.9' }], { complete: true })
    const hub = makeHub({
      async sms() { throw new Error('cancelled with 654321') },
    }, { store })

    const result = await hub.refreshInventory(OWNER, 'b1')

    expect(result).toEqual({
      ok: false,
      kind: 'refresh-failed',
      alias: 'b1',
      inventoryMutated: false,
      resetPerformed: false,
      recovery: 'retry-refresh',
      errorCode: 'cancelled',
    })
    expect(JSON.stringify(result)).not.toContain('654321')
    expect(store.find('b1')?.assets).toEqual([
      { name: 'kept', ip: '10.0.0.9', provenance: 'discovered' },
    ])
    expect(store.find('b1')?.inventory?.revision).toBe(1)
  })

  it.each([
    ['handshake timeout', 'timed-out'],
    ['remote closed', 'remote-closed'],
    ['permission denied', 'connect-failed'],
  ] as const)('classifies refresh transport failure %s as %s', async (message, errorCode) => {
    const hub = makeHub(queuedAsk([]), {
      openIo: async () => { throw new Error(message) },
    })

    const result = await hub.refreshInventory(OWNER, 'b1')

    expect(result).toMatchObject({
      ok: false,
      kind: 'refresh-failed',
      inventoryMutated: false,
      resetPerformed: false,
      recovery: 'retry-refresh',
      errorCode,
    })
    expect(JSON.stringify(result)).not.toContain(message)
  })

  it('SMS ask throw closes the session and empties the list', async () => {
    const ask: AskUser = {
      async sms() {
        throw new Error('用户未提供验证码')
      },
    }
    const hub = makeHub(ask)
    const result = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(result.ok).toBe(false)
    expect(result.status).toBe('closed')
    expect(hub.list(OWNER)).toEqual([])
  })

  it('wrong code twice then good code asks SMS three times and becomes ready', async () => {
    const ask = queuedAsk(['000', '000', '123456'])
    const hub = makeHub(ask)
    const result = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(ask.smsCalls).toBe(3)
    expect(result.ok).toBe(true)
    expect(result.status).toBe('ready')
  })

  it('exec whoami after ready returns root', async () => {
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask)
    const connected = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    const result = await hub.exec(OWNER, { alias: 'b1' }, 'whoami')
    expect(result.ok).toBe(true)
    expect(result.stdout).toContain('root')
    expect(connected.sessionId).toBeTruthy()
  })

  it('second connect without reset reuses the ready session and does not ask again', async () => {
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask)
    const first = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    const second = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(second.ok).toBe(true)
    expect(second.sessionId).toBe(first.sessionId)
    expect(ask.smsCalls).toBe(1)
  })

  it('preserves a ready PTY and requires reset when the requested target changes', async () => {
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask)
    const first = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })

    const second = await hub.connect(OWNER, 'b1', { target: 'other' })

    expect(second).toMatchObject({
      ok: false,
      sessionId: first.sessionId,
      alias: 'b1',
      target: 'test-enapi',
      status: 'ready',
    })
    expect(second.error).toContain('reset=true')
    expect(ask.smsCalls).toBe(1)
    expect(hub.list(OWNER)).toContainEqual(expect.objectContaining({
      sessionId: first.sessionId,
      target: 'test-enapi',
      status: 'ready',
    }))
  })

  it('does not reuse a ready PTY after the alias is deleted and recreated', async () => {
    const ask = queuedAsk(['123456', '123456'])
    const store = tempStore()
    let opens = 0
    const hub = makeHub(ask, {
      store,
      openIo: async () => { opens++; return scriptedIo() },
    })
    const first = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    const old = store.find('b1')!
    store.remove('b1')
    store.upsert({
      alias: 'b1',
      host: old.host,
      port: old.port,
      user: old.user,
      keyPath: old.keyPath,
    })

    const second = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })

    expect(second.ok).toBe(true)
    expect(second.sessionId).not.toBe(first.sessionId)
    expect(opens).toBe(2)
    expect(ask.smsCalls).toBe(2)
    expect(hub.list(OWNER)).toEqual([
      expect.objectContaining({ sessionId: second.sessionId, status: 'ready' }),
    ])
  })

  it('does not use a mutable manual hint to equate a ready PTY with another IP', async () => {
    const ask = queuedAsk(['123456'])
    const store = tempStore()
    const hub = makeHub(ask, { store })
    const first = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    store.addAsset('b1', { name: 'test-enapi', ip: '10.0.0.99' })
    const token = store.beginInventoryRefresh('b1')!
    store.commitInventory(token, [{ name: 'other', ip: '10.0.0.2' }], { complete: true })

    const second = await hub.connect(OWNER, 'b1', { target: '10.0.0.99' })

    expect(second).toMatchObject({
      ok: false,
      sessionId: first.sessionId,
      target: 'test-enapi',
      status: 'ready',
    })
    expect(second.error).toContain('reset=true')
    expect(ask.smsCalls).toBe(1)
  })

  it('reset true asks SMS again', async () => {
    const ask = queuedAsk(['123456', '123456'])
    const hub = makeHub(ask)
    await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    const reset = await hub.connect(OWNER, 'b1', { target: 'test-enapi', reset: true })
    expect(reset.ok).toBe(true)
    expect(reset.status).toBe('ready')
    expect(ask.smsCalls).toBe(2)
  })

  it('keeps a partial target for the agent without selecting a resource', async () => {
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask)
    const result = await hub.connect(OWNER, 'b1', { target: 'e' })
    expect(result.ok).toBe(false)
    expect(result.status).toBe('awaiting-host')
    expect(result.error).toBe('target not found: e')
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
    }
    const hub = makeHub(ask)
    const first = hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    await started
    const second = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(second.ok).toBe(false)
    expect(second.error).toMatch(/busy/i)
    releaseSms('123456')
    const ready = await first
    expect(ready.ok).toBe(true)
    expect(ready.status).toBe('ready')
  })

  it('close by alias empties the list', async () => {
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask)
    await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(hub.list(OWNER).length).toBe(1)
    const closed = hub.close(OWNER, { alias: 'b1' })
    expect(closed.ok).toBe(true)
    expect(hub.list(OWNER)).toEqual([])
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
    const ask = queuedAsk(['111', '222', '333', '444', '555'])
    const hub = makeHub(ask, { openIo: async () => io })
    const result = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(ask.smsCalls).toBe(3)
    expect(result.ok).toBe(false)
    expect(result.status).toBe('closed')
    expect(hub.list(OWNER)).toEqual([])
  })

  it('exec true completes on the next prompt without a second newline', async () => {
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask, { execTimeoutMs: 200 })
    await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    const result = await hub.exec(OWNER, { alias: 'b1' }, 'true')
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
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask, {
      openIo: async () => io,
      now: () => now,
      idleMs: 40,
      waitSliceMs: 10,
      execTimeoutMs: 400,
    })
    await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    const pending = hub.exec(OWNER, { alias: 'b1' }, 'sleep', 300)
    now += 1_000
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(hub.list(OWNER)).toHaveLength(1)
    buffer += '\nme@web:~$ '
    const result = await pending
    expect(result.ok).toBe(true)
  })

  it('advances readOffset on exec timeout so later read does not replay', async () => {
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask, { execTimeoutMs: 80 })
    await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    const result = await hub.exec(OWNER, { alias: 'b1' }, 'hang', 80)
    expect(result.ok).toBe(false)
    expect(result.timedOut).toBe(true)
    expect(result.stdout).toContain('partial-output')
    const later = await hub.read(OWNER, { alias: 'b1' })
    expect(later.ok).toBe(true)
    expect(later.stdout).toBe('')
  })

  it('removes each resolved poll sleep abort listener', async () => {
    const ac = new AbortController()
    const add = vi.spyOn(ac.signal, 'addEventListener')
    const remove = vi.spyOn(ac.signal, 'removeEventListener')
    let buffer = ''
    const io: SessionIo = {
      write(data) {
        if (data === '123456\n') buffer += '\n[1] test-enapi 115.227.41.21\n请选择主机:'
        if (data === '1\n') buffer += '\nme@web:~$ '
      },
      readSince(offset) { return buffer.slice(offset) },
      close() {},
    }
    const hub = makeHub(queuedAsk(['123456']), { openIo: async () => io })
    setTimeout(() => { buffer = '请输入短信验证码:' }, 10)

    const result = await hub.connect(OWNER, 'b1', { target: 'test-enapi', signal: ac.signal })

    const added = add.mock.calls.filter(([type]) => type === 'abort').length
    const removed = remove.mock.calls.filter(([type]) => type === 'abort').length
    expect(result.ok).toBe(true)
    expect(added).toBeGreaterThan(0)
    expect(removed).toBe(added)
  })

  it('forwards connect abort signal to openIo', async () => {
    const seen: Array<AbortSignal | undefined> = []
    const ac = new AbortController()
    const hub = makeHub(queuedAsk(['123456']), {
      openIo: async (_host, options) => {
        seen.push(options?.signal)
        return scriptedIo()
      },
    })
    const result = await hub.connect(OWNER, 'b1', { target: 'test-enapi', signal: ac.signal })
    expect(result.ok).toBe(true)
    expect(seen).toEqual([ac.signal])
  })

  it('forwards connect agent to openIo', async () => {
    const seen: Array<{ id: string } | undefined> = []
    const agent = { id: 'session-owned' }
    const hub = makeHub(queuedAsk(['123456']), {
      openIo: async (_host, options) => {
        seen.push(options?.agent)
        return scriptedIo()
      },
    })
    const result = await hub.connect(OWNER, 'b1', { target: 'test-enapi', agent })
    expect(result.ok).toBe(true)
    expect(seen).toEqual([agent])
  })

  it('preserves a ready alias session during refresh preflight after gateway edits', async () => {
    const ask = queuedAsk(['123456'])
    const store = tempStore()
    const hub = makeHub(ask, { store })
    const ready = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    store.upsert({ alias: 'b1', host: 'changed.example', user: 'me' })

    const result = await hub.refreshInventory(OWNER, 'b1')

    expect(result).toMatchObject({
      ok: false,
      kind: 'reset-required',
      resetPerformed: false,
      session: { sessionId: ready.sessionId, status: 'ready' },
    })
    expect(hub.list(OWNER)).toEqual([
      expect.objectContaining({ sessionId: ready.sessionId, alias: 'b1', status: 'ready' }),
    ])
  })

  it('preflights refresh reset without touching ready sessions and resets only the acknowledged alias', async () => {
    const store = tempStore()
    const keyPath = store.find('b1')!.keyPath
    store.upsert({ alias: 'b2', host: 'bastion-two.example', user: 'me', keyPath })
    let opens = 0
    let refreshBuffer = '请输入短信验证码:'
    const refreshIo: SessionIo = {
      write(data) {
        if (data === '123456\n') {
          refreshBuffer += [
            '\nGateShell',
            'Jump: Use ":{number}<Enter>" to jump to line {number}.',
            '  001: first 10.0.0.1:22 ssh root',
            '1/1, name-asc',
          ].join('\n')
        } else if (data === 'p') {
          refreshBuffer += '\u001b[H\u001b[J  001: first 10.0.0.1:22 ssh root\n1/1, name-asc'
        }
      },
      readSince(offset) { return refreshBuffer.slice(offset) },
      close() {},
    }
    const ask = queuedAsk(['123456', '123456', '123456'])
    const hub = makeHub(ask, {
      store,
      openIo: async () => {
        opens++
        return opens === 3 ? refreshIo : scriptedIo()
      },
      execTimeoutMs: 500,
      menuSettleMs: 20,
      waitSliceMs: 5,
    })
    const readyA = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    const readyB = await hub.connect(OWNER, 'b2', { target: 'other' })

    const preflight = await hub.refreshInventory(OWNER, 'b1')

    expect(preflight).toEqual({
      ok: false,
      kind: 'reset-required',
      alias: 'b1',
      inventoryMutated: false,
      resetPerformed: false,
      session: { sessionId: readyA.sessionId, status: 'ready' },
      recovery: 'acknowledge-reset',
    })
    expect(ask.smsCalls).toBe(2)
    expect(opens).toBe(2)
    expect(store.find('b1')?.inventory).toBeUndefined()

    const refreshed = await hub.refreshInventory(OWNER, 'b1', { reset: true })

    expect(refreshed).toEqual(expect.objectContaining({
      ok: true,
      kind: 'inventory-refreshed',
      resetPerformed: true,
    }))
    expect(refreshed.session?.sessionId).not.toBe(readyA.sessionId)
    expect(hub.list(OWNER)).toContainEqual(expect.objectContaining({
      alias: 'b2',
      sessionId: readyB.sessionId,
      status: 'ready',
    }))
    expect(ask.smsCalls).toBe(3)
    expect(opens).toBe(3)
  })

  it('checks the key file exists before reset closes the live session', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
    const keyPath = join(dir, 'id')
    writeFileSync(keyPath, 'k')
    const store = new ConfigStore(join(dir, 'cfg.json'), () => 1)
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me', keyPath, defaultTarget: 'test-enapi' })
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask, { store })
    const first = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(first.ok).toBe(true)
    unlinkSync(keyPath)
    const reset = await hub.connect(OWNER, 'b1', { target: 'test-enapi', reset: true })
    expect(reset.ok).toBe(false)
    expect(reset.error).toMatch(/private key not found/)
    expect(hub.list(OWNER)).toHaveLength(1)
    expect(hub.list(OWNER)[0]?.sessionId).toBe(first.sessionId)
  })

  it('reports resetPerformed false when acknowledged refresh preflight preserves the ready PTY', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
    const keyPath = join(dir, 'id')
    writeFileSync(keyPath, 'k')
    const store = new ConfigStore(join(dir, 'cfg.json'), () => 1)
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me', keyPath })
    const hub = makeHub(queuedAsk(['123456']), { store })
    const first = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    unlinkSync(keyPath)

    const refresh = await hub.refreshInventory(OWNER, 'b1', { reset: true })

    expect(refresh).toMatchObject({
      ok: false,
      kind: 'refresh-failed',
      inventoryMutated: false,
      resetPerformed: false,
      errorCode: 'connect-failed',
    })
    expect(hub.list(OWNER)).toContainEqual(expect.objectContaining({
      sessionId: first.sessionId,
      status: 'ready',
    }))
  })

  it('0-row menu keeps the session; send index then exec works', async () => {
    let buffer = '请输入短信验证码:'
    let opens = 0
    const io: SessionIo = {
      write(data: string) {
        if (data === '123456\n') {
          buffer += '\n请选择主机:\n(unparsed menu)\n'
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
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask, {
      openIo: async () => {
        opens++
        return io
      },
    })
    const first = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(first.ok).toBe(false)
    expect(first.status).toBe('awaiting-host')
    expect(first.sessionId).toBeTruthy()
    expect(hub.list(OWNER)).toHaveLength(1)
    expect(hub.list(OWNER)[0]?.status).toBe('awaiting-host')
    expect(opens).toBe(1)

    const sent = await hub.send(OWNER, { sessionId: first.sessionId }, '1\n')
    expect(sent.ok).toBe(true)
    expect(hub.list(OWNER)[0]?.status).toBe('ready')

    const result = await hub.exec(OWNER, { sessionId: first.sessionId }, 'whoami')
    expect(result.ok).toBe(true)
    expect(result.stdout).toContain('root')
    expect(opens).toBe(1)
  })

  it('connect without reset resumes awaiting-host instead of opening a second PTY', async () => {
    let buffer = '请输入短信验证码:'
    let opens = 0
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
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask, {
      openIo: async () => {
        opens++
        return io
      },
    })
    const first = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(first.status).toBe('awaiting-host')
    expect(opens).toBe(1)

    buffer += '\nme@web:~$ '
    const second = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(second.ok).toBe(true)
    expect(second.sessionId).toBe(first.sessionId)
    expect(second.status).toBe('ready')
    expect(opens).toBe(1)
  })

  it('remote IO close marks the session closed and later ops hint reconnect', async () => {
    let closer: (() => void) | undefined
    const base = scriptedIo()
    const io = {
      write: (data: string) => base.write(data),
      readSince: (offset: number) => base.readSince(offset),
      close() {},
      onClose(handler: () => void) {
        closer = handler
      },
    } as SessionIo
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask, { openIo: async () => io })
    const connected = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(connected.ok).toBe(true)
    closer?.()

    const exec = await hub.exec(OWNER, { alias: 'b1' }, 'whoami')
    expect(exec.ok).toBe(false)
    expect(exec.error).toMatch(/reconnect|sshx_connect/i)

    const sent = await hub.send(OWNER, { alias: 'b1' }, 'x')
    expect(sent.ok).toBe(false)
    expect(sent.error).toMatch(/reconnect|sshx_connect/i)

    const read = await hub.read(OWNER, { alias: 'b1' })
    expect(read.ok).toBe(false)
    expect(read.error).toMatch(/reconnect|sshx_connect/i)
  })

  it('waits longer than the first-prompt timeout after a menu selection', async () => {
    let buffer = '请输入短信验证码:'
    const io: SessionIo = {
      write(data: string) {
        if (data === '123456\n') {
          buffer += '\n[1] test-enapi  115.227.41.21\n请选择主机:'
        } else if (data === '1\n') {
          setTimeout(() => {
            buffer += '\nme@web:~$ '
          }, 80)
        }
      },
      readSince(offset: number) {
        return buffer.slice(offset)
      },
      close() {},
    }
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask, {
      openIo: async () => io,
      waitSliceMs: 10,
      handshakeTimeoutMs: 30,
      execTimeoutMs: 300,
    })
    const result = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(result.ok).toBe(true)
    expect(result.status).toBe('ready')
  })

  it('exec abort signal stops the poll loop and releases the alias lock', async () => {
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask, { execTimeoutMs: 5_000, waitSliceMs: 10 })
    await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    const ac = new AbortController()
    const started = Date.now()
    const pending = hub.exec(OWNER, { alias: 'b1' }, 'hang', 30_000, ac.signal)
    await new Promise((resolve) => setTimeout(resolve, 30))
    ac.abort()
    const aborted = await pending
    expect(aborted.ok).toBe(false)
    expect(Date.now() - started).toBeLessThan(1_000)
    const again = await hub.exec(OWNER, { alias: 'b1' }, 'whoami')
    expect(again.ok).toBe(true)
    expect(again.stdout).toContain('root')
  })

  it('sweeps idle awaiting-host leftovers', async () => {
    let now = 1_000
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
    const ask = queuedAsk(['123456'])
    const hub = makeHub(ask, {
      openIo: async () => io,
      now: () => now,
      idleMs: 40,
      waitSliceMs: 10,
    })
    const first = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(first.status).toBe('awaiting-host')
    expect(hub.list(OWNER)).toHaveLength(1)
    now += 1_000
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(hub.list(OWNER)).toEqual([])
  })

  it('aborting send during handshake wait fails quickly', async () => {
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
    const hub = makeHub(queuedAsk(['123456']), {
      openIo: async () => io,
      waitSliceMs: 10,
      execTimeoutMs: 5_000,
    })
    const first = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(first.status).toBe('awaiting-host')

    const ac = new AbortController()
    const started = Date.now()
    const pending = hub.send(OWNER, { alias: 'b1' }, '1\n', ac.signal)
    await new Promise((resolve) => setTimeout(resolve, 30))
    ac.abort()
    const aborted = await pending
    expect(aborted.ok).toBe(false)
    expect(aborted.error).toMatch(/abort/i)
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(hub.list(OWNER)[0]?.status).toBe('awaiting-host')
  })

  it('aborting read during handshake wait fails quickly', async () => {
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
    const hub = makeHub(queuedAsk(['123456']), {
      openIo: async () => io,
      waitSliceMs: 10,
      execTimeoutMs: 5_000,
    })
    const first = await hub.connect(OWNER, 'b1', { target: 'test-enapi' })
    expect(first.status).toBe('awaiting-host')

    const ac = new AbortController()
    const started = Date.now()
    const pending = hub.read(OWNER, { alias: 'b1' }, ac.signal)
    await new Promise((resolve) => setTimeout(resolve, 30))
    ac.abort()
    const aborted = await pending
    expect(aborted.ok).toBe(false)
    expect(aborted.error).toMatch(/abort/i)
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(hub.list(OWNER)[0]?.status).toBe('awaiting-host')
  })
})
