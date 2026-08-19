import { tokenNeedsRefresh, type AuthKind } from './auth.ts'
import { MODEL_AUTH_EXPIRED, overlayModelAuth } from './model-auth.ts'
import { emptySnapshot } from './parse.ts'
import type { GrokAuthEntry } from './types.ts'
import type { UsageSnapshot } from './types.ts'

export interface UsageStoreDeps {
  ttlMs: number
  now: () => number
  loadAuth: () => Promise<AuthKind>
  fetchBilling: (token: string) => Promise<UsageSnapshot>
  refreshAuth: (entry: GrokAuthEntry) => Promise<GrokAuthEntry>
  syncModelAuth?: (entry: GrokAuthEntry) => Promise<void>
  modelAuthExpired?: () => Promise<boolean>
}

interface Cache {
  snapshot: UsageSnapshot
  at: number
}

export class UsageStore {
  private cache: Cache | undefined
  private lastOk: UsageSnapshot | undefined
  private loggingIn = false

  constructor(private readonly deps: UsageStoreDeps) {}

  setLoggingIn(value: boolean): void {
    this.loggingIn = value
  }

  isLoggingIn(): boolean {
    return this.loggingIn
  }

  async getStatus(): Promise<UsageSnapshot> {
    if (this.loggingIn) {
      return emptySnapshot('logging-in', '等待浏览器确认…', {
        email: this.lastOk?.email ?? null,
        fetchedAt: this.lastOk?.fetchedAt ?? null,
      })
    }
    const now = this.deps.now()
    if (this.cache !== undefined && now - this.cache.at < this.deps.ttlMs) {
      return this.cache.snapshot
    }
    return this.refresh()
  }

  async refresh(): Promise<UsageSnapshot> {
    if (this.loggingIn) {
      return emptySnapshot('logging-in', '等待浏览器确认…', {
        email: this.lastOk?.email ?? null,
        fetchedAt: this.lastOk?.fetchedAt ?? null,
      })
    }
    const snapshot = await this.loadFresh()
    this.cache = { snapshot, at: this.deps.now() }
    if (snapshot.status === 'ok' && snapshot.message === null) this.lastOk = snapshot
    return snapshot
  }

  private async loadFresh(): Promise<UsageSnapshot> {
    const auth = await this.deps.loadAuth()
    if (auth.kind === 'logged-out') {
      return emptySnapshot('logged-out', '请先登录 SuperGrok')
    }
    if (auth.kind === 'team') {
      return emptySnapshot('unavailable', '团队额度暂不可用', { email: auth.entry.email })
    }
    let entry = auth.entry
    if (tokenNeedsRefresh(entry, this.deps.now())) {
      try {
        entry = await this.deps.refreshAuth(entry)
      } catch {
        return emptySnapshot('expired', '请先登录 SuperGrok', { email: entry.email })
      }
    }
    if (this.deps.syncModelAuth !== undefined) {
      await this.deps.syncModelAuth(entry)
    }
    let snapshot = await this.deps.fetchBilling(entry.key)
    snapshot = withIdentity(snapshot, entry)
    if (snapshot.status === 'expired') {
      try {
        entry = await this.deps.refreshAuth(entry)
        snapshot = withIdentity(await this.deps.fetchBilling(entry.key), entry)
      } catch {
        return emptySnapshot('expired', '请先登录 SuperGrok', { email: entry.email })
      }
    }
    if (snapshot.status === 'unavailable' && this.lastOk !== undefined) {
      return { ...this.lastOk, message: snapshot.message }
    }
    if (this.deps.modelAuthExpired !== undefined && await this.deps.modelAuthExpired()) {
      return overlayModelAuth(snapshot, true, MODEL_AUTH_EXPIRED)
    }
    return snapshot
  }
}

function withIdentity(snapshot: UsageSnapshot, entry: GrokAuthEntry): UsageSnapshot {
  return {
    ...snapshot,
    email: snapshot.email ?? entry.email,
  }
}
