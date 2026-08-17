export interface TrustedRequestLike {
  socket: { remoteAddress?: string }
  headers: { host?: string; origin?: string; 'sec-fetch-site'?: string } & Record<string, string | string[] | undefined>
}

export function trustedRequest(req: TrustedRequestLike): boolean {
  const remote = req.socket.remoteAddress
  if (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') return false
  if (header(req, 'sec-fetch-site') === 'cross-site') return false
  const host = header(req, 'host')
  if (host === undefined) return false
  const origin = header(req, 'origin')
  if (origin === undefined) return true
  try {
    return new URL(origin).host === new URL(`http://${host}`).host
  } catch {
    return false
  }
}

function header(req: TrustedRequestLike, name: string): string | undefined {
  const value = req.headers[name]
  return typeof value === 'string' ? value : undefined
}

export const HOSTS_PATH = '/plugins/dsh-ssh-interact/hosts'
export const LIVE_PATH = '/plugins/dsh-ssh-interact/live'

export interface HostWriteInput {
  host: string
  user: string
  keyPath?: string
  port?: number
  passphrase?: string
  defaultTarget?: string
}

export function parseHostBody(body: unknown): HostWriteInput | string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'body must be a JSON object'
  const value = body as Record<string, unknown>
  if (typeof value.host !== 'string' || value.host.trim() === '') return 'host is required'
  if (typeof value.user !== 'string' || value.user.trim() === '') return 'user is required'
  if (value.keyPath !== undefined && typeof value.keyPath !== 'string') return 'keyPath must be a string'
  const input: HostWriteInput = {
    host: value.host.trim(),
    user: value.user.trim(),
  }
  if (typeof value.keyPath === 'string') input.keyPath = value.keyPath.trim()
  if (value.port !== undefined) {
    if (typeof value.port !== 'number' || !Number.isInteger(value.port) || value.port < 1 || value.port > 65535) {
      return 'port must be an integer in 1..65535'
    }
    input.port = value.port
  }
  if (value.passphrase !== undefined) {
    if (typeof value.passphrase !== 'string') return 'passphrase must be a string'
    input.passphrase = value.passphrase
  }
  if (value.defaultTarget !== undefined) {
    if (typeof value.defaultTarget !== 'string') return 'defaultTarget must be a string'
    input.defaultTarget = value.defaultTarget
  }
  return input
}
