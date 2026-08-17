import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { trustedRequest } from './http.ts'
import {
  addItem,
  archiveItem,
  createEnvironment,
  deleteEnvironment,
  renameEnvironment,
  reopenItem,
  updateItem,
} from './model.ts'
import { PLUGIN_PATH, resolveStorePath } from './paths.ts'
import { LOAD_IO_ERROR, SAVE_ERROR, type ReleaseStore } from './store.ts'
import type { EnvAction, ItemType, ModelResult, ReleaseFile } from './types.ts'

export interface RouteDeps {
  store: ReleaseStore
  configuredStorePath?: string
  now: () => string
  id: () => string
}

export async function handleReleaseRequest(
  input: { method: string; pathname: string; workspace?: string; body?: unknown },
  deps: RouteDeps,
): Promise<{ status: number; value: unknown }> {
  const method = input.method.toUpperCase()
  try {
    const pathname = normalizePath(input.pathname)
    const route = matchRoute(pathname)
    if (!route) return { status: 404, value: { error: 'not found' } }
    if (!allowedMethod(route.kind, method)) return { status: 405, value: { error: 'method not allowed' } }

    const resolved = resolveStorePath({
      storePath: deps.configuredStorePath,
      workspaceCwd: input.workspace,
    })
    if (!resolved.ok) return fail(resolved.error)
    const storePath = resolved.value

    const loaded = await deps.store.load(storePath)
    if (!loaded.ok) return fail(loaded.error)
    const file = loaded.value

    if (route.kind === 'snapshot') return ok(storePath, file)

    const next = applyRoute(route, method, file, input.body, deps)
    if (!next.ok) return fail(next.error)
    const saved = await deps.store.save(storePath, next.value)
    if (!saved.ok) return fail(saved.error)
    return ok(storePath, next.value)
  } catch {
    return ioFail(method)
  }
}

export function registerReleaseRoutes(ctx: Context, deps: RouteDeps): () => void {
  return ctx.webServer.register({
    kind: 'prefix',
    path: PLUGIN_PATH,
    handler: async (req, res) => {
      try {
        if (!trustedRequest(req)) {
          req.resume()
          json(res, 403, { error: 'forbidden' })
          return
        }

        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const pathname = url.pathname.startsWith(PLUGIN_PATH)
          ? url.pathname.slice(PLUGIN_PATH.length) || '/'
          : url.pathname

        let body: unknown
        if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'DELETE') {
          const parsed = await readJsonBody(req)
          if (!parsed.ok) {
            json(res, 400, { error: 'bad json' })
            return
          }
          body = parsed.value
        } else {
          req.resume()
        }

        const result = await handleReleaseRequest({
          method: req.method ?? 'GET',
          pathname,
          workspace: requestHeader(req, 'x-dsh-workspace'),
          body,
        }, deps)
        json(res, result.status, result.value)
      } catch {
        json(res, 500, { error: ioError((req.method ?? 'GET').toUpperCase()) })
      }
    },
  })
}

type Route =
  | { kind: 'snapshot' }
  | { kind: 'envs' }
  | { kind: 'env'; id: string }
  | { kind: 'items' }
  | { kind: 'item'; id: string }
  | { kind: 'archive'; id: string }
  | { kind: 'reopen'; id: string }

function normalizePath(pathname: string): string {
  const withSlash = pathname.startsWith('/') ? pathname : `/${pathname}`
  return withSlash.length > 1 && withSlash.endsWith('/') ? withSlash.slice(0, -1) : withSlash
}

function matchRoute(pathname: string): Route | undefined {
  if (pathname === '/snapshot') return { kind: 'snapshot' }
  if (pathname === '/envs') return { kind: 'envs' }
  if (pathname === '/items') return { kind: 'items' }
  const env = /^\/envs\/([^/]+)$/.exec(pathname)
  if (env) return { kind: 'env', id: env[1]! }
  const archive = /^\/items\/([^/]+)\/archive$/.exec(pathname)
  if (archive) return { kind: 'archive', id: archive[1]! }
  const reopen = /^\/items\/([^/]+)\/reopen$/.exec(pathname)
  if (reopen) return { kind: 'reopen', id: reopen[1]! }
  const item = /^\/items\/([^/]+)$/.exec(pathname)
  if (item) return { kind: 'item', id: item[1]! }
  return undefined
}

function allowedMethod(kind: Route['kind'], method: string): boolean {
  if (kind === 'snapshot') return method === 'GET'
  if (kind === 'envs' || kind === 'items' || kind === 'archive' || kind === 'reopen') return method === 'POST'
  if (kind === 'env') return method === 'PATCH' || method === 'DELETE'
  return method === 'PATCH'
}

function applyRoute(
  route: Exclude<Route, { kind: 'snapshot' }>,
  method: string,
  file: ReleaseFile,
  body: unknown,
  deps: RouteDeps,
): ModelResult<ReleaseFile> {
  if (route.kind === 'envs') {
    return createEnvironment(file, { id: deps.id(), name: str(body, 'name') ?? '', now: deps.now() })
  }
  if (route.kind === 'env') {
    if (method === 'DELETE') return deleteEnvironment(file, { id: route.id })
    return renameEnvironment(file, { id: route.id, name: str(body, 'name') ?? '' })
  }
  if (route.kind === 'items') return createReleaseItem(file, body, deps)
  if (route.kind === 'item') return patchReleaseItem(file, route.id, body, deps)
  if (route.kind === 'archive') return archiveItem(file, { id: route.id, now: deps.now() })
  return reopenItem(file, { id: route.id, now: deps.now() })
}

function createReleaseItem(file: ReleaseFile, body: unknown, deps: RouteDeps): ModelResult<ReleaseFile> {
  const type = str(body, 'type') as ItemType | undefined
  return addItem(file, {
    id: deps.id(),
    now: deps.now(),
    envId: str(body, 'envId') ?? '',
    type: type ?? '' as ItemType,
    title: str(body, 'title') ?? '',
    note: str(body, 'note'),
    sql: type === 'sql' ? { statement: str(body, 'statement') ?? '', database: str(body, 'database') } : undefined,
    env: type === 'env'
      ? { key: str(body, 'key') ?? '', value: str(body, 'value'), action: (str(body, 'action') ?? 'set') as EnvAction }
      : undefined,
    other: type === 'other' ? { detail: str(body, 'detail') } : undefined,
  })
}

function patchReleaseItem(
  file: ReleaseFile,
  id: string,
  body: unknown,
  deps: RouteDeps,
): ModelResult<ReleaseFile> {
  const item = file.items.find(entry => entry.id === id)
  if (!item) return { ok: false, error: '事项不存在' }
  return updateItem(file, {
    id,
    now: deps.now(),
    title: str(body, 'title'),
    note: str(body, 'note'),
    sql: item.type === 'sql' && (has(body, 'statement') || has(body, 'database'))
      ? { statement: str(body, 'statement'), database: str(body, 'database') }
      : undefined,
    env: item.type === 'env' && (has(body, 'key') || has(body, 'value') || has(body, 'action'))
      ? { key: str(body, 'key'), value: str(body, 'value'), action: str(body, 'action') as EnvAction | undefined }
      : undefined,
    other: item.type === 'other' && has(body, 'detail') ? { detail: str(body, 'detail') } : undefined,
  })
}

function ok(storePath: string, file: ReleaseFile): { status: number; value: unknown } {
  return { status: 200, value: { storePath, file } }
}

function fail(error: string): { status: number; value: unknown } {
  if (error === LOAD_IO_ERROR || error === SAVE_ERROR) return { status: 500, value: { error } }
  return { status: 400, value: { error } }
}

function ioError(method: string): string {
  return method === 'GET' || method === 'HEAD' ? LOAD_IO_ERROR : SAVE_ERROR
}

function ioFail(method: string): { status: number; value: unknown } {
  return { status: 500, value: { error: ioError(method) } }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(body: unknown, key: string): string | undefined {
  if (!isRecord(body)) return undefined
  const value = body[key]
  return typeof value === 'string' ? value : undefined
}

function has(body: unknown, key: string): boolean {
  return isRecord(body) && key in body
}

function requestHeader(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name]
  return typeof value === 'string' ? value : undefined
}

async function readJsonBody(req: IncomingMessage): Promise<{ ok: true; value: unknown } | { ok: false }> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (raw.trim() === '') return { ok: true, value: undefined }
  try {
    return { ok: true, value: JSON.parse(raw) }
  } catch {
    return { ok: false }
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
