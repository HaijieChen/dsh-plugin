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
import { importEverythingOAuth } from './everything-import.ts'
import { everythingOAuthPath } from './everything-store.ts'
import { writeEverythingOAuthTokens } from './everything-sync.ts'
import { GrokLoginRunner } from './login.ts'
import { everythingOAuthExpired } from './model-auth.ts'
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
  const wait = login.wait.bind(login)
  login.wait = async () => {
    const result = await wait()
    if (result.ok) {
      await importEverythingOAuth('live:grok-auth', {
        origin: `http://127.0.0.1:${ctx.webServer.port}`,
        fetchImpl: fetch,
      })
    }
    return result
  }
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
    syncModelAuth: async (entry) => {
      const expires = entry.expiresAt === null ? Date.now() + 3_600_000 : Date.parse(entry.expiresAt)
      await writeEverythingOAuthTokens(
        everythingOAuthPath(),
        ['grok-oauth', 'xai'],
        {
          access: entry.key,
          refresh: entry.refreshToken,
          expires: Number.isFinite(expires) ? expires : Date.now() + 3_600_000,
        },
        {
          readText: (path) => readFile(path, 'utf8'),
          writeJson: writeAuthJson,
        },
      ).catch(() => undefined)
    },
    modelAuthExpired: async () => {
      try {
        const text = await readFile(everythingOAuthPath(), 'utf8')
        return everythingOAuthExpired(JSON.parse(text) as unknown, ['grok-oauth', 'xai'], Date.now())
      } catch {
        return false
      }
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
