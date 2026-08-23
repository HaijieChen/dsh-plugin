import { describe, expect, it } from 'vitest'
import { isValidResourceQuery, normalizeIpv4, searchResources } from '../src/resource-search.ts'

interface Candidate {
  id: string
  name: string
  ip?: string
}

const candidates: Candidate[] = [
  { id: 'exact-name', name: 'app', ip: '10.0.0.1' },
  { id: 'prefix', name: 'app-test', ip: '10.0.0.2' },
  { id: 'substring', name: 'my-app-worker', ip: '10.0.0.3' },
]

const key = (candidate: Candidate) => candidate.id

describe('searchResources', () => {
  it('returns exact IP and exact case-insensitive name reasons', () => {
    const byIp = searchResources(candidates, '10.0.0.2', { key })
    expect(byIp.state).toBe('unique')
    expect(byIp.matches).toEqual([
      expect.objectContaining({ candidate: candidates[1], reason: 'exact-ip' }),
    ])
    expect(byIp.resolvedTarget).toBe('10.0.0.2')

    const byName = searchResources(candidates, 'APP', { key })
    expect(byName.state).toBe('unique')
    expect(byName.matches[0]?.reason).toBe('exact-name')
    expect(byName.resolvedTarget).toBe('10.0.0.1')
  })

  it('lets exact matches outrank prefix and substring candidates', () => {
    const result = searchResources(candidates, 'app', { key })
    expect(result.state).toBe('unique')
    expect(result.fullMatchCount).toBe(1)
    expect(result.matches[0]?.candidate.id).toBe('exact-name')
  })

  it('keeps exact IP and exact name collisions ambiguous in one best tier', () => {
    const result = searchResources([
      { id: 'by-ip', name: 'database', ip: '10.0.0.8' },
      { id: 'by-name', name: '10.0.0.8' },
    ], '10.0.0.8', { key })

    expect(result.state).toBe('ambiguous')
    expect(result.fullMatchCount).toBe(2)
    expect(result.matches.map((match) => match.reason).sort()).toEqual(['exact-ip', 'exact-name'])
    expect(result.resolvedTarget).toBeUndefined()
  })

  it('uses deterministic best-tier ordering and full counts despite truncation', () => {
    const result = searchResources([
      { id: 'z', name: 'web-z' },
      { id: 'a', name: 'web-a' },
      { id: 'm', name: 'web-m' },
    ], 'web-', { key, limit: 2 })

    expect(result.state).toBe('ambiguous')
    expect(result.fullMatchCount).toBe(3)
    expect(result.matches.map((match) => match.candidate.id)).toEqual(['a', 'm'])
    expect(result.resolvedTarget).toBeUndefined()
  })

  it('falls back to the complete candidate name when a unique match has no IP', () => {
    const result = searchResources([{ id: 'only', name: 'app-production' }], 'prod', { key })
    expect(result.state).toBe('unique')
    expect(result.resolvedTarget).toBe('app-production')
  })

  it('never exposes a malformed IPv4-shaped candidate name as a target', () => {
    const result = searchResources([{ id: 'bad', name: '999.0.0.1' }], '999.', { key })
    expect(result.state).toBe('unique')
    expect(result.resolvedTarget).toBeUndefined()
  })

  it('rejects empty, numeric-only, and malformed full IPv4 queries', () => {
    expect(isValidResourceQuery('app')).toBe(true)
    expect(isValidResourceQuery('10.20.32.1')).toBe(true)
    expect(isValidResourceQuery('')).toBe(false)
    expect(isValidResourceQuery('24')).toBe(false)
    expect(isValidResourceQuery('999.0.0.1')).toBe(false)
    expect(searchResources(candidates, '', { key }).state).toBe('invalid')
    expect(searchResources(candidates, '24', { key }).state).toBe('invalid')
    expect(searchResources(candidates, '999.0.0.1', { key }).state).toBe('invalid')
  })

  it('returns no-match without a resolved target', () => {
    const result = searchResources(candidates, 'missing', { key })
    expect(result.state).toBe('no-match')
    expect(result.fullMatchCount).toBe(0)
    expect(result.matches).toEqual([])
    expect(result.resolvedTarget).toBeUndefined()
  })
})

describe('normalizeIpv4', () => {
  it('accepts canonical IPv4 and rejects ambiguous or out-of-range octets', () => {
    expect(normalizeIpv4(' 10.20.32.1 ')).toBe('10.20.32.1')
    expect(normalizeIpv4('10.20.32.256')).toBeUndefined()
    expect(normalizeIpv4('10.020.32.1')).toBeUndefined()
    expect(normalizeIpv4('10.20.32')).toBeUndefined()
  })
})
