import { describe, expect, it, vi } from 'vitest'
import { GuiConnect } from '../src/gui-connect.ts'
import type { AskUser, ConnectResult, InventoryRefreshResult, OwnerId, SessionHub } from '../src/session.ts'

function fakeHub() {
  const closed: OwnerId[] = []
  const hub = {
    list() {
      return []
    },
    async connect(ownerId: OwnerId, alias: string, options?: { ask?: AskUser }): Promise<ConnectResult> {
      const code = await options?.ask?.sms(`OTP for ${ownerId}:`)
      return {
        ok: true,
        alias,
        sessionId: `ssh-${ownerId}`,
        target: code,
        status: 'ready',
      }
    },
    close(ownerId: OwnerId) {
      closed.push(ownerId)
      return { ok: true, closed: 1 }
    },
  } as unknown as SessionHub
  return { hub, closed }
}

describe('GuiConnect owner isolation', () => {
  it('keeps simultaneous MFA prompts and answers independent', async () => {
    const { hub } = fakeHub()
    const gui = new GuiConnect(hub)

    const ownerA = gui.connect('owner-a', 'b1', { target: 'target-a' })
    const ownerB = gui.connect('owner-b', 'b1', { target: 'target-b' })

    expect(gui.snapshot('owner-a').prompt?.detail).toBe('OTP for owner-a:')
    expect(gui.snapshot('owner-b').prompt?.detail).toBe('OTP for owner-b:')

    gui.answer('owner-b', '222222')
    await expect(ownerB).resolves.toMatchObject({ target: '222222' })
    expect(gui.snapshot('owner-b').prompt).toBeUndefined()
    expect(gui.snapshot('owner-a').prompt?.detail).toBe('OTP for owner-a:')

    gui.answer('owner-a', '111111')
    await expect(ownerA).resolves.toMatchObject({ target: '111111' })
  })

  it('rejects a same-owner inflight alias mismatch without attaching to the first promise', async () => {
    let resolveFirst!: (result: ConnectResult) => void
    const first = new Promise<ConnectResult>((resolve) => { resolveFirst = resolve })
    const hub = {
      list() { return [] },
      connect(_ownerId: OwnerId, alias: string) {
        return alias === 'a' ? first : Promise.resolve({ ok: true, alias, status: 'ready' })
      },
      close() { return { ok: true, closed: 0 } },
    } as unknown as SessionHub
    const gui = new GuiConnect(hub)

    const pendingA = gui.connect('owner-a', 'a')
    const resultB = await gui.connect('owner-a', 'b')

    expect(resultB).toEqual({ ok: false, alias: 'b', status: 'closed', error: 'owner busy with alias a' })
    expect(gui.snapshot('owner-a').alias).toBe('a')
    resolveFirst({ ok: true, alias: 'a', status: 'ready' })
    await pendingA
  })

  it('bridges refresh MFA without exposing it in the typed result', async () => {
    const hub = {
      list() { return [] },
      async refreshInventory(
        ownerId: OwnerId,
        alias: string,
        options?: { ask?: AskUser },
      ): Promise<InventoryRefreshResult> {
        await options?.ask?.sms(`Refresh OTP for ${ownerId}:`)
        return {
          ok: true,
          kind: 'inventory-refreshed',
          alias,
          inventoryMutated: true,
          resetPerformed: false,
          session: { sessionId: 's-refresh', status: 'awaiting-host' },
          inventory: { revision: 1, generation: 1, committedAt: 1 },
          recovery: 'connect',
        }
      },
      close() { return { ok: true, closed: 0 } },
    } as unknown as SessionHub
    const gui = new GuiConnect(hub)

    const pending = gui.refreshInventory('owner-a', 'b1')
    expect(gui.snapshot('owner-a').prompt?.detail).toBe('Refresh OTP for owner-a:')
    gui.answer('owner-a', '123456')
    const result = await pending

    expect(result.ok).toBe(true)
    expect('screen' in result).toBe(false)
    expect(JSON.stringify(result)).not.toContain('123456')
  })

  it('does not expose a stale connect result while refresh is active or failed', async () => {
    let resolveRefresh!: (result: InventoryRefreshResult) => void
    const refreshPending = new Promise<InventoryRefreshResult>((resolve) => { resolveRefresh = resolve })
    const hub = {
      list() { return [] },
      async connect(_ownerId: OwnerId, alias: string): Promise<ConnectResult> {
        return { ok: true, alias, sessionId: 'old-session', target: 'old-target', status: 'ready' }
      },
      refreshInventory() { return refreshPending },
      close() { return { ok: true, closed: 0 } },
    } as unknown as SessionHub
    const gui = new GuiConnect(hub)
    await gui.connect('owner-a', 'b1', { target: 'old-target' })

    const pending = gui.refreshInventory('owner-a', 'b1', { reset: true })

    expect(gui.snapshot('owner-a')).toEqual({ alias: 'b1', status: 'connecting' })
    resolveRefresh({
      ok: false,
      kind: 'refresh-failed',
      alias: 'b1',
      inventoryMutated: false,
      resetPerformed: true,
      recovery: 'retry-refresh',
      errorCode: 'connect-failed',
    })
    await pending
    expect(gui.snapshot('owner-a')).toEqual({ alias: 'b1', status: 'idle' })
  })

  it('excludes connect and duplicate refresh while a refresh is pending, then cleans up', async () => {
    let resolveRefresh!: (result: InventoryRefreshResult) => void
    const refreshPending = new Promise<InventoryRefreshResult>((resolve) => { resolveRefresh = resolve })
    let refreshCalls = 0
    let connectCalls = 0
    const hub = {
      list() { return [] },
      async connect(_ownerId: OwnerId, alias: string): Promise<ConnectResult> {
        connectCalls++
        return { ok: true, alias, sessionId: `s${connectCalls}`, status: 'ready' }
      },
      refreshInventory() { refreshCalls++; return refreshPending },
      close() { return { ok: true, closed: 0 } },
    } as unknown as SessionHub
    const gui = new GuiConnect(hub)

    const pending = gui.refreshInventory('owner-a', 'b1')
    const connect = await gui.connect('owner-a', 'b1', { target: 'app' })
    const duplicate = await gui.refreshInventory('owner-a', 'b1')

    expect(connect).toMatchObject({ ok: false, error: 'owner busy with alias b1' })
    expect(duplicate).toMatchObject({ ok: false, errorCode: 'alias-busy' })
    expect(refreshCalls).toBe(1)
    expect(connectCalls).toBe(0)
    resolveRefresh({
      ok: false,
      kind: 'refresh-failed',
      alias: 'b1',
      inventoryMutated: false,
      resetPerformed: false,
      recovery: 'retry-refresh',
      errorCode: 'incomplete',
    })
    await pending

    await expect(gui.connect('owner-a', 'b1', { target: 'app' })).resolves.toMatchObject({ ok: true })
    expect(connectCalls).toBe(1)
  })

  it('aborts a connection that has not reached an MFA prompt yet', async () => {
    let aborted = false
    const hub = {
      list() { return [] },
      connect(_ownerId: OwnerId, alias: string, options?: { signal?: AbortSignal }): Promise<ConnectResult> {
        return new Promise((resolve) => {
          options?.signal?.addEventListener('abort', () => {
            aborted = true
            resolve({ ok: false, alias, status: 'closed', error: 'cancelled' })
          }, { once: true })
        })
      },
      close() { return { ok: true, closed: 0 } },
    } as unknown as SessionHub
    const gui = new GuiConnect(hub)
    const pending = gui.connect('owner-a', 'b1')

    gui.close('owner-a')

    const settled = await Promise.race([
      pending.then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 50)),
    ])
    expect(settled).toBe(true)
    expect(aborted).toBe(true)
  })

  it('prunes detached owner state after the idle window', async () => {
    vi.useFakeTimers()
    try {
      let now = 0
      const { hub } = fakeHub()
      const gui = new GuiConnect(hub, { stateIdleMs: 40, now: () => now })
      const connected = gui.connect('owner-a', 'b1')
      gui.answer('owner-a', '111111')
      await connected
      expect(gui.snapshot('owner-a').status).toBe('ready')

      now = 41
      await vi.advanceTimersByTimeAsync(10)

      expect(gui.snapshot('owner-a')).toEqual({ status: 'idle' })
      gui.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('closes only the requested owner state', async () => {
    const { hub, closed } = fakeHub()
    const gui = new GuiConnect(hub)
    const ownerA = gui.connect('owner-a', 'b1')
    const ownerB = gui.connect('owner-b', 'b1')

    gui.close('owner-b')
    await expect(ownerB).resolves.toMatchObject({ ok: false, error: 'cancelled' })
    expect(closed).toEqual(['owner-b'])
    expect(gui.snapshot('owner-a').prompt).toBeDefined()

    gui.answer('owner-a', '111111')
    await ownerA
  })
})
