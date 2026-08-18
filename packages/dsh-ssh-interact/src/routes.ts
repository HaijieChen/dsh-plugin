import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { HOSTS_PATH, LIVE_PATH, parseHostBody, trustedRequest } from './http.ts'
import type { GuiConnect } from './gui-connect.ts'
import type { ConfigStore } from './store.ts'

const MAX_JSON_BODY_BYTES = 64 * 1024

export function registerHostRoutes(ctx: Context, store: ConfigStore, gui: GuiConnect): () => void {
  const disposeHosts = ctx.webServer.register({
    kind: 'prefix',
    path: HOSTS_PATH,
    handler: async (req, res) => {
      if (!trustedRequest(req)) {
        writeJson(res, 403, { error: 'forbidden' })
        return
      }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const rest = url.pathname === HOSTS_PATH ? '' : url.pathname.slice(HOSTS_PATH.length + 1)
      const parts = rest === '' ? [] : rest.split('/').map((part) => decodeURIComponent(part))
      const alias = parts[0]
      try {
        if (req.method === 'GET' && alias === undefined) {
          writeJson(res, 200, { hosts: store.list().map((entry) => store.describe(entry)) })
          return
        }
        if (req.method === 'POST' && alias !== undefined && parts[1] === 'assets') {
          const body = await readJsonBody(req) as Record<string, unknown>
          const name = typeof body.name === 'string' ? body.name.trim() : ''
          const ip = typeof body.ip === 'string' ? body.ip.trim() : ''
          if (name === '') {
            writeJson(res, 400, { error: 'name is required' })
            return
          }
          const asset = ip === '' ? { name } : { name, ip }
          const entry = store.addAsset(alias, asset)
          if (entry === undefined) {
            writeJson(res, 404, { error: 'alias not found' })
            return
          }
          writeJson(res, 200, { ok: true, host: store.describe(entry) })
          return
        }
        if (req.method === 'POST' && alias !== undefined && parts[1] === 'default') {
          const body = await readJsonBody(req) as Record<string, unknown>
          const target = typeof body.target === 'string' ? body.target : ''
          const entry = store.setDefaultTarget(alias, target)
          if (entry === undefined) {
            writeJson(res, 404, { error: 'alias not found' })
            return
          }
          writeJson(res, 200, { ok: true, host: store.describe(entry) })
          return
        }
        if (req.method === 'PUT' && alias !== undefined && parts[1] === undefined) {
          const body = await readJsonBody(req)
          if (body === undefined) {
            writeJson(res, 400, { error: 'invalid JSON body' })
            return
          }
          const parsed = parseHostBody(body)
          if (typeof parsed === 'string') {
            writeJson(res, 400, { error: parsed })
            return
          }
          const entry = store.upsert({ alias, ...parsed })
          writeJson(res, 200, { ok: true, host: store.describe(entry) })
          return
        }
        if (req.method === 'DELETE' && alias !== undefined) {
          if (!store.remove(alias)) {
            writeJson(res, 404, { error: 'alias not found' })
            return
          }
          writeJson(res, 200, { ok: true, alias })
          return
        }
        writeJson(res, 405, { error: 'method not allowed' })
      } catch (error) {
        writeJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
      }
    },
  })

  const disposeLive = ctx.webServer.register({
    kind: 'prefix',
    path: LIVE_PATH,
    handler: async (req, res) => {
      if (!trustedRequest(req)) {
        writeJson(res, 403, { error: 'forbidden' })
        return
      }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const rest = url.pathname === LIVE_PATH ? '' : url.pathname.slice(LIVE_PATH.length + 1)
      try {
        if (req.method === 'GET' && rest === '') {
          writeJson(res, 200, gui.snapshot())
          return
        }
        if (req.method === 'POST' && rest === 'connect') {
          const body = await readJsonBody(req) as Record<string, unknown>
          const alias = typeof body.alias === 'string' ? body.alias : ''
          if (alias === '') {
            writeJson(res, 400, { error: 'alias is required' })
            return
          }
          const target = typeof body.target === 'string' ? body.target : undefined
          const discover = body.discover === true
          writeJson(res, 200, gui.start(alias, { target, reset: true, discover }))
          return
        }
        if (req.method === 'POST' && rest === 'answer') {
          const body = await readJsonBody(req) as Record<string, unknown>
          const value = typeof body.value === 'string' ? body.value : ''
          if (value.trim() === '') {
            writeJson(res, 400, { error: 'value is required' })
            return
          }
          writeJson(res, 200, gui.answer(value))
          return
        }
        if (req.method === 'POST' && rest === 'close') {
          writeJson(res, 200, gui.close())
          return
        }
        writeJson(res, 405, { error: 'method not allowed' })
      } catch (error) {
        writeJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
      }
    },
  })

  return () => {
    disposeHosts()
    disposeLive()
  }
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = chunk as Buffer
    size += buffer.length
    if (size > MAX_JSON_BODY_BYTES) return undefined
    chunks.push(buffer)
  }
  if (chunks.length === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    return undefined
  }
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}
