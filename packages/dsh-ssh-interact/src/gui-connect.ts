import { PromptBridge } from './prompt-bridge.ts'
import type { ConnectResult, InventoryRefreshResult, OwnerId, SessionHub } from './session.ts'

export interface LiveSnapshot {
  alias?: string
  status: string
  sessionId?: string
  target?: string
  error?: string
  prompt?: { kind: 'sms'; detail: string }
}

interface OwnerState {
  bridge: PromptBridge
  controller?: AbortController
  inflight?: Promise<ConnectResult>
  refreshInflight?: Promise<InventoryRefreshResult>
  last?: ConnectResult
  lastRefresh?: InventoryRefreshResult
  alias?: string
  lastUsed: number
}

const DEFAULT_STATE_IDLE_MS = 30 * 60_000

export class GuiConnect {
  private readonly hub: SessionHub
  private readonly states = new Map<OwnerId, OwnerState>()
  private readonly now: () => number
  private readonly stateIdleMs: number
  private readonly sweeper: ReturnType<typeof setInterval>

  constructor(hub: SessionHub, options?: { stateIdleMs?: number; now?: () => number }) {
    this.hub = hub
    this.now = options?.now ?? Date.now
    this.stateIdleMs = options?.stateIdleMs ?? DEFAULT_STATE_IDLE_MS
    this.sweeper = setInterval(() => this.sweepIdle(), Math.max(10, this.stateIdleMs / 4))
    this.sweeper.unref?.()
  }

  snapshot(ownerId: OwnerId): LiveSnapshot {
    const state = this.states.get(ownerId)
    if (state === undefined) return { status: 'idle' }
    state.lastUsed = this.now()
    const prompt = state.bridge.pending
    const live = state.alias === undefined
      ? undefined
      : this.hub.list(ownerId).find((row) => row.alias === state.alias)
    const result = state.last
    const refresh = state.lastRefresh
    const status = live?.status
      ?? result?.status
      ?? refresh?.session?.status
      ?? (state.inflight || state.refreshInflight ? 'connecting' : 'idle')
    const snap: LiveSnapshot = { status }
    if (state.alias !== undefined) snap.alias = state.alias
    if (live?.sessionId !== undefined) snap.sessionId = live.sessionId
    else if (result?.sessionId !== undefined) snap.sessionId = result.sessionId
    else if (refresh?.session !== undefined) snap.sessionId = refresh.session.sessionId
    if (live?.target !== undefined) snap.target = live.target
    else if (result?.target !== undefined) snap.target = result.target
    if (result?.ok === false && result.error !== undefined) snap.error = result.error
    if (prompt !== undefined) snap.prompt = prompt
    return snap
  }

  async connect(
    ownerId: OwnerId,
    alias: string,
    options?: { target?: string; reset?: boolean; discover?: boolean; signal?: AbortSignal },
  ): Promise<ConnectResult> {
    const current = this.states.get(ownerId)
    if (
      (current?.inflight !== undefined || current?.refreshInflight !== undefined)
      && current.alias !== alias
    ) {
      return {
        ok: false,
        alias,
        status: 'closed',
        error: `owner busy with alias ${current.alias ?? 'unknown'}`,
      }
    }
    if (current?.refreshInflight !== undefined) {
      return { ok: false, alias, status: 'closed', error: `owner busy with alias ${current.alias ?? 'unknown'}` }
    }
    this.start(ownerId, alias, options)
    const state = this.states.get(ownerId)
    if (state?.inflight !== undefined) return state.inflight
    return state?.last ?? { ok: false, alias, status: 'closed', error: 'connect did not start' }
  }

  async refreshInventory(
    ownerId: OwnerId,
    alias: string,
    options?: { reset?: boolean; signal?: AbortSignal },
  ): Promise<InventoryRefreshResult> {
    const current = this.states.get(ownerId)
    if (current?.inflight !== undefined || current?.refreshInflight !== undefined) {
      return {
        ok: false,
        kind: 'refresh-failed',
        alias,
        inventoryMutated: false,
        resetPerformed: false,
        recovery: 'retry-refresh',
        errorCode: 'alias-busy',
      }
    }

    const state = this.ownerState(ownerId)
    state.alias = alias
    state.last = undefined
    state.lastRefresh = undefined
    const controller = new AbortController()
    state.controller = controller
    const signal = options?.signal === undefined
      ? controller.signal
      : AbortSignal.any([options.signal, controller.signal])
    const promise = this.hub.refreshInventory(ownerId, alias, {
      reset: options?.reset,
      signal,
      ask: state.bridge,
    }).then((result) => {
      if (this.states.get(ownerId) === state) {
        state.lastRefresh = result
        state.refreshInflight = undefined
        state.lastUsed = this.now()
        if (state.controller === controller) state.controller = undefined
      }
      return result
    }, () => {
      const failed: InventoryRefreshResult = {
        ok: false,
        kind: 'refresh-failed',
        alias,
        inventoryMutated: false,
        resetPerformed: false,
        recovery: 'retry-refresh',
        errorCode: 'internal-error',
      }
      if (this.states.get(ownerId) === state) {
        state.lastRefresh = failed
        state.refreshInflight = undefined
        state.lastUsed = this.now()
        if (state.controller === controller) state.controller = undefined
      }
      return failed
    })
    state.refreshInflight = promise
    return promise
  }

  private start(
    ownerId: OwnerId,
    alias: string,
    options?: { target?: string; reset?: boolean; discover?: boolean; signal?: AbortSignal },
  ): LiveSnapshot {
    const state = this.ownerState(ownerId)
    if (state.inflight !== undefined || state.refreshInflight !== undefined) return this.snapshot(ownerId)
    state.alias = alias
    state.last = undefined
    state.lastRefresh = undefined
    const controller = new AbortController()
    state.controller = controller
    const signal = options?.signal === undefined
      ? controller.signal
      : AbortSignal.any([options.signal, controller.signal])
    state.inflight = this.hub.connect(ownerId, alias, {
      target: options?.target,
      reset: options?.reset,
      discover: options?.discover,
      signal,
      ask: state.bridge,
    }).then((result) => {
      if (this.states.get(ownerId) === state) {
        state.last = result
        state.inflight = undefined
        state.lastUsed = this.now()
        if (state.controller === controller) state.controller = undefined
      }
      return result
    }, (error: unknown) => {
      const failed: ConnectResult = {
        ok: false,
        alias,
        status: 'closed',
        error: error instanceof Error ? error.message : String(error),
      }
      if (this.states.get(ownerId) === state) {
        state.last = failed
        state.inflight = undefined
        state.lastUsed = this.now()
        if (state.controller === controller) state.controller = undefined
      }
      return failed
    })
    return this.snapshot(ownerId)
  }

  answer(ownerId: OwnerId, value: string): LiveSnapshot {
    const state = this.states.get(ownerId)
    if (state === undefined || !state.bridge.answer(value)) {
      const snap = this.snapshot(ownerId)
      snap.error = '当前没有等待中的输入'
      return snap
    }
    return this.snapshot(ownerId)
  }

  close(ownerId: OwnerId): LiveSnapshot {
    const state = this.states.get(ownerId)
    state?.controller?.abort(new Error('cancelled'))
    state?.bridge.cancel()
    this.hub.close(ownerId, {})
    this.states.delete(ownerId)
    return { status: 'idle' }
  }

  dispose(): void {
    clearInterval(this.sweeper)
    for (const state of this.states.values()) {
      state.controller?.abort(new Error('disposed'))
      state.bridge.cancel('disposed')
    }
    this.states.clear()
  }

  private ownerState(ownerId: OwnerId): OwnerState {
    let state = this.states.get(ownerId)
    if (state !== undefined) return state
    state = { bridge: new PromptBridge(), lastUsed: this.now() }
    this.states.set(ownerId, state)
    return state
  }

  private sweepIdle(): void {
    const now = this.now()
    for (const [ownerId, state] of this.states) {
      if (state.inflight !== undefined || state.refreshInflight !== undefined || state.bridge.pending !== undefined) continue
      if (now - state.lastUsed <= this.stateIdleMs) continue
      if (this.hub.list(ownerId).length !== 0) continue
      this.states.delete(ownerId)
    }
  }
}
