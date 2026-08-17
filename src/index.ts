import { writeFile, chmod, readFile } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import z from 'schemastery'

declare module '@deepseek-ai/cordis' {
  interface Events {
    'agent/status'(payload: { status: 'idle' | 'running' }): void
  }
}
import { DEFAULT_AUTH_PATH, loadGrokAuth, refreshGrokAuth } from './auth.ts'
import { fetchBilling } from './billing.ts'
import { GrokLoginRunner } from './login.ts'
import { registerUsageRoutes } from './routes.ts'
import { UsageStore } from './store.ts'

export const name = 'grok-usage'

export const inject = ['webServer']

export interface Config {
  enabled?: boolean
  pollIntervalMs?: number
}

export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true),
  pollIntervalMs: z.number().min(10_000).default(300_000),
})

export function apply(ctx: Context, config: Config = {}): void {
  const enabled = config.enabled ?? true
  const pollIntervalMs = config.pollIntervalMs ?? 300_000
  if (!enabled) return

  const login = new GrokLoginRunner()
  const store = new UsageStore({
    ttlMs: pollIntervalMs,
    now: () => Date.now(),
    loadAuth: () => loadGrokAuth(DEFAULT_AUTH_PATH),
    fetchBilling: (token) => fetchBilling(token, {
      nowIso: new Date().toISOString(),
      fetchImpl: fetch,
    }),
    refreshAuth: async (entry) => {
      const text = await readFile(DEFAULT_AUTH_PATH, 'utf8')
      const document = JSON.parse(text) as unknown
      if (typeof document !== 'object' || document === null || Array.isArray(document)) {
        throw new Error('auth.json is not an object')
      }
      return refreshGrokAuth(entry, {
        now: () => Date.now(),
        authPath: DEFAULT_AUTH_PATH,
        document: document as Record<string, unknown>,
        fetchImpl: fetch,
        writeJson: writeAuthJson,
      })
    },
  })

  ctx.effect(() => registerUsageRoutes(ctx, store, login), 'dsh-grok-usage: routes')
  ctx.effect(() => {
    const timer = setInterval(() => {
      void store.refresh()
    }, pollIntervalMs)
    void store.refresh()
    return () => clearInterval(timer)
  }, 'dsh-grok-usage: poll')
  ctx.on('agent/status', (payload) => {
    if (payload.status !== 'idle') return
    void store.refresh()
  })
}

async function writeAuthJson(path: string, json: unknown, mode: number): Promise<void> {
  await writeFile(path, `${JSON.stringify(json, null, 2)}\n`, { mode })
  await chmod(path, mode)
}
