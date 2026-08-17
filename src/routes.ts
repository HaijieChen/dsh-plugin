import type { ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { trustedRequest } from './http.ts'
import { LOGIN_CANCEL_PATH, LOGIN_PATH, REFRESH_PATH, STATUS_PATH } from './paths.ts'
import type { GrokLoginRunner } from './login.ts'
import type { UsageStore } from './store.ts'

export function registerUsageRoutes(ctx: Context, store: UsageStore, login: GrokLoginRunner): () => void {
  const routes = [
    ctx.webServer.register({
      kind: 'exact',
      path: STATUS_PATH,
      handler: async (req, res) => {
        if (req.method !== 'GET') return json(res, 405, { error: 'method not allowed' })
        if (!trustedRequest(req)) return json(res, 403, { error: 'forbidden' })
        json(res, 200, await store.getStatus())
      },
    }),
    ctx.webServer.register({
      kind: 'exact',
      path: REFRESH_PATH,
      handler: async (req, res) => {
        if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
        if (!trustedRequest(req)) return json(res, 403, { error: 'forbidden' })
        json(res, 200, await store.refresh())
      },
    }),
    ctx.webServer.register({
      kind: 'exact',
      path: LOGIN_PATH,
      handler: async (req, res) => {
        if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
        if (!trustedRequest(req)) return json(res, 403, { error: 'forbidden' })
        const result = login.start()
        if (!result.started) {
          json(res, 200, { started: false, error: result.error ?? 'login failed' })
          return
        }
        store.setLoggingIn(true)
        void login.wait().then(async (waited) => {
          store.setLoggingIn(false)
          if (!waited.ok && waited.output.length > 0) {
            await store.refresh()
            return
          }
          await store.refresh()
        })
        json(res, 200, { started: true, ...await store.getStatus() })
      },
    }),
    ctx.webServer.register({
      kind: 'exact',
      path: LOGIN_CANCEL_PATH,
      handler: async (req, res) => {
        if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
        if (!trustedRequest(req)) return json(res, 403, { error: 'forbidden' })
        login.cancel()
        store.setLoggingIn(false)
        json(res, 200, await store.getStatus())
      },
    }),
  ]
  return () => {
    for (const dispose of routes) dispose()
  }
}

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(value))
}

