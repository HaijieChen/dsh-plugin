import { describe, expect, it } from 'vitest'
import { EMPTY_FILE } from '../src/model.ts'
import { ReleaseStore, type StoreIo } from '../src/store.ts'
import { trustedRequest } from '../src/http.ts'
import { handleReleaseRequest, registerReleaseRoutes, type RouteDeps } from '../src/routes.ts'

function request(overrides: {
  remoteAddress?: string
  host?: string
  origin?: string
  secFetchSite?: string
}): { socket: { remoteAddress?: string }; headers: Record<string, string | undefined> } {
  return {
    socket: { remoteAddress: overrides.remoteAddress ?? '127.0.0.1' },
    headers: {
      host: 'host' in overrides ? overrides.host : '127.0.0.1:3080',
      origin: overrides.origin,
      'sec-fetch-site': overrides.secFetchSite,
    },
  }
}

function memoryIo(initial?: Record<string, string>): StoreIo & { files: Record<string, string> } {
  const files = { ...(initial ?? {}) }
  const modes: Record<string, number> = {}
  return {
    files,
    async readFile(path) {
      if (!(path in files)) {
        const err = new Error('ENOENT') as NodeJS.ErrnoException
        err.code = 'ENOENT'
        throw err
      }
      return files[path]!
    },
    async writeFile(path, data) {
      files[path] = data
    },
    async mkdir() {},
    async rename(from, to) {
      files[to] = files[from]!
      delete files[from]
      modes[to] = modes[from]!
      delete modes[from]
    },
    async chmod() {},
  }
}

function setup(overrides: Partial<RouteDeps> = {}) {
  const io = memoryIo()
  let n = 0
  const deps: RouteDeps = {
    store: new ReleaseStore(io),
    now: () => '2026-08-17T00:00:00.000Z',
    id: () => `id-${++n}`,
    ...overrides,
  }
  return { io, deps }
}

const workspace = '/proj'
const storePath = '/proj/.dsh/release-board.json'

describe('trustedRequest', () => {
  it('allows loopback same-origin requests', () => {
    expect(trustedRequest(request({}))).toBe(true)
    expect(trustedRequest(request({ remoteAddress: '::1', origin: 'http://127.0.0.1:3080' }))).toBe(true)
    expect(trustedRequest(request({ remoteAddress: '::ffff:127.0.0.1' }))).toBe(true)
  })

  it('rejects non-loopback, cross-site, or origin mismatch', () => {
    expect(trustedRequest(request({ remoteAddress: '8.8.8.8' }))).toBe(false)
    expect(trustedRequest(request({ secFetchSite: 'cross-site' }))).toBe(false)
    expect(trustedRequest(request({ origin: 'http://evil.example' }))).toBe(false)
    expect(trustedRequest(request({ host: undefined }))).toBe(false)
  })
})

describe('handleReleaseRequest', () => {
  it('snapshots an empty file', async () => {
    const { deps } = setup()
    const result = await handleReleaseRequest({
      method: 'GET',
      pathname: '/snapshot',
      workspace,
    }, deps)
    expect(result.status).toBe(200)
    expect(result.value).toEqual({ storePath, file: EMPTY_FILE })
  })

  it('creates an environment', async () => {
    const { deps } = setup()
    const result = await handleReleaseRequest({
      method: 'POST',
      pathname: '/envs',
      workspace,
      body: { name: '测试' },
    }, deps)
    expect(result.status).toBe(200)
    expect(result.value).toMatchObject({
      storePath,
      file: {
        version: 1,
        environments: [{ id: 'id-1', name: '测试', createdAt: '2026-08-17T00:00:00.000Z' }],
        items: [],
      },
    })
  })

  it('rejects delete when the env still has an open item', async () => {
    const { deps } = setup()
    await handleReleaseRequest({
      method: 'POST',
      pathname: '/envs',
      workspace,
      body: { name: '测试' },
    }, deps)
    await handleReleaseRequest({
      method: 'POST',
      pathname: '/items',
      workspace,
      body: { envId: 'id-1', type: 'other', title: '检查日志' },
    }, deps)

    const result = await handleReleaseRequest({
      method: 'DELETE',
      pathname: '/envs/id-1',
      workspace,
    }, deps)
    expect(result.status).toBeGreaterThanOrEqual(400)
    expect(result.status).toBeLessThan(500)
    expect(result.value).toEqual({ error: '还有未完成事项，不能删除环境' })
  })

  it('archives an item', async () => {
    const { deps } = setup()
    await handleReleaseRequest({
      method: 'POST',
      pathname: '/envs',
      workspace,
      body: { name: '测试' },
    }, deps)
    await handleReleaseRequest({
      method: 'POST',
      pathname: '/items',
      workspace,
      body: { envId: 'id-1', type: 'other', title: '检查日志' },
    }, deps)

    const result = await handleReleaseRequest({
      method: 'POST',
      pathname: '/items/id-2/archive',
      workspace,
    }, deps)
    expect(result.status).toBe(200)
    expect(result.value).toMatchObject({
      storePath,
      file: {
        items: [{ id: 'id-2', status: 'archived', archivedAt: '2026-08-17T00:00:00.000Z' }],
      },
    })
  })

  it('returns 400 JSON when the file is corrupt', async () => {
    const io = memoryIo({ [storePath]: '{' })
    const result = await handleReleaseRequest({
      method: 'GET',
      pathname: '/snapshot',
      workspace,
    }, { ...setup().deps, store: new ReleaseStore(io) })
    expect(result.status).toBe(400)
    expect(result.value).toEqual({ error: '发布单文件损坏或版本不支持，请先备份再处理' })
  })

  it('returns 500 JSON when load hits a non-ENOENT IO error', async () => {
    const io = memoryIo()
    io.readFile = async () => {
      const err = new Error('EACCES') as NodeJS.ErrnoException
      err.code = 'EACCES'
      throw err
    }
    const result = await handleReleaseRequest({
      method: 'GET',
      pathname: '/snapshot',
      workspace,
    }, { ...setup().deps, store: new ReleaseStore(io) })
    expect(result.status).toBe(500)
    expect(result.value).toEqual({ error: '读取发布单失败' })
  })

  it('returns 500 JSON when save fails', async () => {
    const io = memoryIo()
    io.mkdir = async () => {
      throw new Error('ENOSPC')
    }
    const result = await handleReleaseRequest({
      method: 'POST',
      pathname: '/envs',
      workspace,
      body: { name: '测试' },
    }, { ...setup().deps, store: new ReleaseStore(io) })
    expect(result.status).toBe(500)
    expect(result.value).toEqual({ error: '写入发布单失败' })
  })

  it('returns 500 JSON when handleReleaseRequest hits an unexpected throw', async () => {
    const result = await handleReleaseRequest({
      method: 'GET',
      pathname: '/snapshot',
      workspace,
    }, {
      ...setup().deps,
      store: {
        async load() {
          throw new Error('boom')
        },
        async save() {
          throw new Error('boom')
        },
      } as unknown as ReleaseStore,
    })
    expect(result.status).toBe(500)
    expect(result.value).toEqual({ error: '读取发布单失败' })
  })
})

describe('registerReleaseRoutes', () => {
  it('returns JSON 500 when the handler throws', async () => {
    let handler: ((req: unknown, res: unknown) => Promise<void>) | undefined
    const ctx = {
      webServer: {
        register(route: { handler: (req: unknown, res: unknown) => Promise<void> }) {
          handler = route.handler
          return () => {}
        },
      },
    }
    registerReleaseRoutes(ctx as never, setup().deps)

    const chunks: string[] = []
    const headers: unknown[] = []
    const res = {
      writeHead(status: number, value: unknown) {
        headers.push([status, value])
      },
      end(data: string) {
        chunks.push(data)
      },
    }
    const req = {
      method: 'GET',
      url: 'http://[',
      headers: { host: '127.0.0.1:3080' },
      socket: { remoteAddress: '127.0.0.1' },
      resume() {},
    }
    await handler!(req, res)
    expect(headers[0]).toEqual([500, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    }])
    expect(JSON.parse(chunks[0]!)).toEqual({ error: '读取发布单失败' })
  })
})
