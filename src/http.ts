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
