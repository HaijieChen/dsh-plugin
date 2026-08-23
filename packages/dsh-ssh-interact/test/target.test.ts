import { describe, expect, it } from 'vitest'
import { authorizedLoginUsername } from '../src/target.ts'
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
    expect(() => authorizedLoginUsername('me@fixed', '10.20.32.1', discovered, 'fresh'))
      .toThrow('SSH user must not contain @')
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
