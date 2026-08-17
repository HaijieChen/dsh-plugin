import type { HostMenuRow } from './prompt.ts'
import type { AskUser } from './session.ts'

export interface PendingPrompt {
  kind: 'sms' | 'host'
  detail: string
  rows?: HostMenuRow[]
}

export class PromptBridge implements AskUser {
  pending: PendingPrompt | undefined
  private resolvePending: ((value: string) => void) | undefined
  private rejectPending: ((error: Error) => void) | undefined

  sms(detail: string, signal?: AbortSignal): Promise<string> {
    return this.wait({ kind: 'sms', detail }, signal)
  }

  chooseHost(rows: HostMenuRow[], screen: string, signal?: AbortSignal): Promise<string> {
    return this.wait({ kind: 'host', detail: screen, rows }, signal)
  }

  answer(value: string): boolean {
    const resolve = this.resolvePending
    if (resolve === undefined) return false
    this.clear()
    resolve(value.trim())
    return true
  }

  cancel(reason = 'cancelled'): void {
    const reject = this.rejectPending
    if (reject === undefined) return
    this.clear()
    reject(new Error(reason))
  }

  private wait(prompt: PendingPrompt, signal?: AbortSignal): Promise<string> {
    this.cancel('superseded')
    this.pending = prompt
    return new Promise<string>((resolve, reject) => {
      this.resolvePending = resolve
      this.rejectPending = reject
      const onAbort = () => {
        signal?.removeEventListener('abort', onAbort)
        if (this.resolvePending !== resolve) return
        this.clear()
        reject(new Error('aborted'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  private clear(): void {
    this.pending = undefined
    this.resolvePending = undefined
    this.rejectPending = undefined
  }
}
