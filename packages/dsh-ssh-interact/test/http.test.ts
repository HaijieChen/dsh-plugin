import { describe, expect, it } from 'vitest'
import { parseHostBody, trustedRequest } from '../src/http.ts'
import { registerHostRoutes } from '../src/routes.ts'

describe('trustedRequest', () => {
  it('accepts loopback without origin', () => {
    expect(trustedRequest({
      socket: { remoteAddress: '127.0.0.1' },
      headers: { host: '127.0.0.1:3080' },
    })).toBe(true)
  })

  it('rejects cross-site', () => {
    expect(trustedRequest({
      socket: { remoteAddress: '127.0.0.1' },
      headers: { host: '127.0.0.1:3080', 'sec-fetch-site': 'cross-site' },
    })).toBe(false)
  })
})

interface CapturedResponse {
  status: number
  body: unknown
}

function liveHandler(gui: object) {
  const registrations: Array<{ handler: (req: object, res: object) => Promise<void> }> = []
  const ctx = {
    webServer: {
      register(spec: { handler: (req: object, res: object) => Promise<void> }) {
        registrations.push(spec)
        return () => {}
      },
    },
  }
  registerHostRoutes(ctx as never, {} as never, gui as never)
  return registrations[1]!.handler
}

async function requestLive(
  handler: (req: object, res: object) => Promise<void>,
  method: string,
  url: string,
  body?: unknown,
): Promise<CapturedResponse> {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  let status = 0
  let result: unknown
  const req = {
    method,
    url,
    headers: { host: '127.0.0.1:3080' },
    socket: { remoteAddress: '127.0.0.1' },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
  }
  const res = {
    writeHead(nextStatus: number) { status = nextStatus },
    end(text: string) { result = JSON.parse(text) as unknown },
  }
  await handler(req, res)
  return { status, body: result }
}

describe('live route ownership', () => {
  it('requires an owner instead of returning global state', async () => {
    const gui = { snapshot: () => ({ status: 'ready' }) }
    const response = await requestLive(liveHandler(gui), 'GET', '/plugins/dsh-ssh-interact/live')
    expect(response).toEqual({ status: 400, body: { error: 'owner is required' } })
  })

  it('scopes status and answers to the requested owner', async () => {
    const seen: string[] = []
    const gui = {
      snapshot(ownerId: string) {
        seen.push(`snapshot:${ownerId}`)
        return { status: 'awaiting-sms' }
      },
      answer(ownerId: string, value: string) {
        seen.push(`answer:${ownerId}:${value}`)
        return { status: 'connecting' }
      },
    }
    const handler = liveHandler(gui)
    const status = await requestLive(handler, 'GET', '/plugins/dsh-ssh-interact/live?owner=owner-a')
    const answer = await requestLive(
      handler,
      'POST',
      '/plugins/dsh-ssh-interact/live/answer?owner=owner-b',
      { value: '654321' },
    )
    expect(status.status).toBe(200)
    expect(answer.status).toBe(200)
    expect(seen).toEqual(['snapshot:owner-a', 'answer:owner-b:654321'])
  })
})

describe('parseHostBody', () => {
  it('requires host and user; keyPath is optional', () => {
    expect(parseHostBody({})).toBe('host is required')
    expect(parseHostBody({ host: 'h', user: 'u' })).toEqual({ host: 'h', user: 'u' })
  })

  it('accepts a valid payload', () => {
    expect(parseHostBody({
      host: 'bastion.example',
      user: 'me',
      keyPath: '~/.ssh/id',
      port: 60022,
      defaultTarget: '10.0.0.1',
    })).toEqual({
      host: 'bastion.example',
      user: 'me',
      keyPath: '~/.ssh/id',
      port: 60022,
      defaultTarget: '10.0.0.1',
    })
  })

  it('rejects a bad port', () => {
    expect(parseHostBody({
      host: 'h',
      user: 'u',
      keyPath: '/k',
      port: 0,
    })).toBe('port must be an integer in 1..65535')
  })
})
