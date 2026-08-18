import { PromptBridge } from './prompt-bridge.ts'
import type { ConnectResult, SessionHub } from './session.ts'

export interface LiveSnapshot {
  alias?: string
  status: string
  sessionId?: string
  target?: string
  error?: string
  prompt?: { kind: 'sms' | 'host'; detail: string; rows?: Array<{ index: string; name: string; ip?: string }> }
}

export class GuiConnect {
  private readonly hub: SessionHub
  private readonly bridge = new PromptBridge()
  private inflight: Promise<ConnectResult> | undefined
  private last: ConnectResult | undefined
  private alias: string | undefined

  constructor(hub: SessionHub) {
    this.hub = hub
  }

  snapshot(): LiveSnapshot {
    const prompt = this.bridge.pending
    const live = this.alias === undefined ? undefined : this.hub.list().find((row) => row.alias === this.alias)
    const result = this.last
    const status = live?.status ?? result?.status ?? (this.inflight ? 'connecting' : 'idle')
    const snap: LiveSnapshot = { status }
    if (this.alias !== undefined) snap.alias = this.alias
    if (live?.sessionId !== undefined) snap.sessionId = live.sessionId
    else if (result?.sessionId !== undefined) snap.sessionId = result.sessionId
    if (live?.target !== undefined) snap.target = live.target
    else if (result?.target !== undefined) snap.target = result.target
    if (result?.ok === false && result.error !== undefined) snap.error = result.error
    if (prompt !== undefined) snap.prompt = prompt
    return snap
  }

  async connect(alias: string, options?: { target?: string; reset?: boolean; discover?: boolean; signal?: AbortSignal }): Promise<ConnectResult> {
    this.start(alias, options)
    if (this.inflight !== undefined) return this.inflight
    return this.last ?? { ok: false, alias, status: 'closed', error: 'connect did not start' }
  }

  start(alias: string, options?: { target?: string; reset?: boolean; discover?: boolean; signal?: AbortSignal }): LiveSnapshot {
    if (this.inflight !== undefined) return this.snapshot()
    this.alias = alias
    this.last = undefined
    this.inflight = this.hub.connect(alias, {
      target: options?.target,
      reset: options?.reset,
      discover: options?.discover,
      signal: options?.signal,
      ask: this.bridge,
    }).then((result) => {
      this.last = result
      this.inflight = undefined
      return result
    }, (error: unknown) => {
      const failed: ConnectResult = {
        ok: false,
        alias,
        status: 'closed',
        error: error instanceof Error ? error.message : String(error),
      }
      this.last = failed
      this.inflight = undefined
      return failed
    })
    return this.snapshot()
  }

  answer(value: string): LiveSnapshot {
    if (!this.bridge.answer(value)) {
      const snap = this.snapshot()
      snap.error = '当前没有等待中的输入'
      return snap
    }
    return this.snapshot()
  }

  close(): LiveSnapshot {
    this.bridge.cancel()
    if (this.alias !== undefined) this.hub.close({ alias: this.alias })
    this.inflight = undefined
    this.last = undefined
    return this.snapshot()
  }
}
