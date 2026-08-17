import { describe, expect, it } from 'vitest'
import { trustedRequest } from '../src/http.ts'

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
