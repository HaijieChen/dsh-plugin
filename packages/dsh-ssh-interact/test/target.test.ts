import { describe, expect, it } from 'vitest'
import { authorizedLoginUsername, loginUsername, resolveAsset } from '../src/target.ts'
import type { InteractHost } from '../src/types.ts'

const host: InteractHost = {
  alias: 'b1',
  host: 'bastion.example',
  port: 60022,
  user: 'chenhaijie',
  assets: [
    { name: 'app-test32.1', ip: '10.20.32.1', index: '12' },
    { name: 'other', ip: '10.0.0.2', index: '2' },
  ],
  createdAt: 1,
  updatedAt: 1,
}

describe('loginUsername', () => {
  it('uses user@ip when target is a known asset name', () => {
    expect(loginUsername(host.user, 'app-test32.1', host)).toBe('chenhaijie@10.20.32.1')
  })

  it('uses user@ip when target is already an IPv4', () => {
    expect(loginUsername('me', '10.20.32.1')).toBe('me@10.20.32.1')
  })

  it('leaves the bastion user unchanged without a resolvable target', () => {
    expect(loginUsername(host.user, undefined, host)).toBe('chenhaijie')
    expect(loginUsername(host.user, 'unknown', host)).toBe('chenhaijie')
  })

  it('rejects malformed or non-canonical IPv4 direct-login targets', () => {
    expect(loginUsername('me', '999.0.0.1')).toBe('me')
    expect(loginUsername('me', '10.020.32.1')).toBe('me')
  })
})

describe('authorizedLoginUsername', () => {
  const discovered = {
    ...host,
    assets: [
      { name: 'app-production', ip: '10.20.32.1', provenance: 'discovered' as const },
      { name: 'collision', ip: '10.20.32.2', provenance: 'discovered' as const },
      { name: '10.20.32.2', ip: '10.20.32.3', provenance: 'discovered' as const },
    ],
  }

  it('authorizes only fresh exact discovered mappings with canonical IPs', () => {
    expect(authorizedLoginUsername('me', 'APP-PRODUCTION', discovered, 'fresh')).toBe('me@10.20.32.1')
    expect(authorizedLoginUsername('me', '10.20.32.1', discovered, 'fresh')).toBe('me@10.20.32.1')
    expect(authorizedLoginUsername('me@fixed', '10.20.32.1', discovered, 'fresh')).toBe('me@fixed')
    expect(authorizedLoginUsername('me', 'production', discovered, 'fresh')).toBe('me')
    expect(authorizedLoginUsername('me', '10.20.32.2', discovered, 'fresh')).toBe('me')
  })

  it('rejects stale, unknown, manual, legacy, observed, and invalid-IP mappings', () => {
    for (const freshness of ['stale', 'unknown'] as const) {
      expect(authorizedLoginUsername('me', 'app-production', discovered, freshness)).toBe('me')
    }
    for (const provenance of ['operator-managed', 'legacy-preserved', 'observed'] as const) {
      expect(authorizedLoginUsername('me', 'app', {
        ...host,
        assets: [{ name: 'app', ip: '10.0.0.1', provenance }],
      }, 'fresh')).toBe('me')
    }
    expect(authorizedLoginUsername('me', 'bad', {
      ...host,
      assets: [{ name: 'bad', ip: '999.0.0.1', provenance: 'discovered' }],
    }, 'fresh')).toBe('me')
  })
})

describe('resolveAsset', () => {
  it('matches a unique name or ip', () => {
    expect(resolveAsset(host, 'app-test32.1')?.ip).toBe('10.20.32.1')
    expect(resolveAsset(host, '10.20.32.1')?.name).toBe('app-test32.1')
  })

  it('uses best-tier uniqueness instead of first-match order', () => {
    const tiered: InteractHost = {
      ...host,
      assets: [
        { name: 'app-test', ip: '10.0.0.2' },
        { name: 'app', ip: '10.0.0.1' },
      ],
    }
    expect(resolveAsset(tiered, 'app')?.ip).toBe('10.0.0.1')
  })

  it('does not resolve collisions across exact IP and exact name', () => {
    const collision: InteractHost = {
      ...host,
      assets: [
        { name: 'database', ip: '10.0.0.8' },
        { name: '10.0.0.8' },
      ],
    }
    expect(resolveAsset(collision, '10.0.0.8')).toBeUndefined()
  })
})
