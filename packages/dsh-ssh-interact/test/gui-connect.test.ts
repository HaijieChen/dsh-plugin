import { describe, expect, it, vi } from 'vitest'
import { GuiConnect } from '../src/gui-connect.ts'
import type { AskUser, ConnectResult, OwnerId, SessionHub } from '../src/session.ts'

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
