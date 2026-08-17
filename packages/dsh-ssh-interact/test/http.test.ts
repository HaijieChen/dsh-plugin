import { describe, expect, it } from 'vitest'
import { parseHostBody, trustedRequest } from '../src/http.ts'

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
