import type { HostMenuRow } from './prompt.ts'
import type { AskUser } from './session.ts'

export interface PendingPrompt {
  kind: 'sms' | 'host'
  detail: string
  rows?: HostMenuRow[]
}

interface PendingWait {
  resolve: (value: string) => void
  reject: (error: Error) => void
  signal?: AbortSignal
  onAbort?: () => void
  timer?: ReturnType<typeof setTimeout>
}

export class PromptBridge implements AskUser {
  pending: PendingPrompt | undefined
  private waiter: PendingWait | undefined

  constructor(private readonly timeoutMs = 180_000) {}

  sms(detail: string, signal?: AbortSignal): Promise<string> {
    return this.wait({ kind: 'sms', detail }, signal)
  }

  chooseHost(rows: HostMenuRow[], screen: string, signal?: AbortSignal): Promise<string> {
    return this.wait({ kind: 'host', detail: screen, rows }, signal)
  }

  answer(value: string): boolean {
    const waiter = this.waiter
    if (waiter === undefined) return false
    return this.settle(waiter, () => { waiter.resolve(value.trim()) })
  }

  cancel(reason = 'cancelled'): void {
    const waiter = this.waiter
    if (waiter === undefined) return
    this.reject(waiter, reason)
  }

  private wait(prompt: PendingPrompt, signal?: AbortSignal): Promise<string> {
    this.cancel('superseded')
    this.pending = prompt
    return new Promise<string>((resolve, reject) => {
      const waiter: PendingWait = { resolve, reject, signal }
      const onAbort = () => { this.reject(waiter, 'aborted') }
      const timeoutMessage = prompt.kind === 'sms'
        ? 'SMS input timed out'
        : 'host selection timed out'
      waiter.onAbort = onAbort
      waiter.timer = setTimeout(() => { this.reject(waiter, timeoutMessage) }, this.timeoutMs)
      this.waiter = waiter
      signal?.addEventListener('abort', onAbort, { once: true })
      if (signal?.aborted) onAbort()
    })
  }

  private reject(waiter: PendingWait, reason: string): void {
    this.settle(waiter, () => { waiter.reject(new Error(reason)) })
  }

  private settle(waiter: PendingWait, action: () => void): boolean {
    if (this.waiter !== waiter) return false
    this.waiter = undefined
    this.pending = undefined
    if (waiter.timer !== undefined) clearTimeout(waiter.timer)
    if (waiter.signal !== undefined && waiter.onAbort !== undefined) {
      waiter.signal.removeEventListener('abort', waiter.onAbort)
    }
    action()
    return true
  }
}
