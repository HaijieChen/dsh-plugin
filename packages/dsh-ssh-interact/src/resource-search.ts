export type ResourceMatchReason =
  | 'exact-ip'
  | 'exact-name'
  | 'name-prefix'
  | 'name-substring'
  | 'ip-substring'

export type ResourceSearchState = 'invalid' | 'no-match' | 'unique' | 'ambiguous'

export interface ResourceCandidate {
  name: string
  ip?: string
}

export interface ResourceMatch<T extends ResourceCandidate> {
  candidate: T
  reason: ResourceMatchReason
}

export interface ResourceSearchResult<T extends ResourceCandidate> {
  query: string
  state: ResourceSearchState
  fullMatchCount: number
  matches: Array<ResourceMatch<T>>
  resolvedTarget?: string
}

export interface ResourceSearchOptions<T extends ResourceCandidate> {
  limit?: number
  key?: (candidate: T) => string
}

interface RankedMatch<T extends ResourceCandidate> extends ResourceMatch<T> {
  rank: number
  key: string
  position: number
}

const NUMERIC_RE = /^\d+$/
const FULL_IPV4_SHAPE_RE = /^\d+(?:\.\d+){3}$/

export function normalizeIpv4(value: string): string | undefined {
  const trimmed = value.trim()
  const parts = trimmed.split('.')
  if (parts.length !== 4) return undefined
  const normalized: string[] = []
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return undefined
    const octet = Number(part)
    if (!Number.isSafeInteger(octet) || octet > 255) return undefined
    normalized.push(String(octet))
  }
  return normalized.join('.')
}

export function isValidResourceQuery(query: string): boolean {
  const needle = query.trim()
  return needle !== ''
    && !NUMERIC_RE.test(needle)
    && (!FULL_IPV4_SHAPE_RE.test(needle) || normalizeIpv4(needle) !== undefined)
}

export function searchResources<T extends ResourceCandidate>(
  candidates: readonly T[],
  query: string,
  options: ResourceSearchOptions<T> = {},
): ResourceSearchResult<T> {
  const needle = query.trim()
  if (!isValidResourceQuery(needle)) return emptyResult(needle, 'invalid')

  const loweredNeedle = needle.toLowerCase()
  const queryIp = normalizeIpv4(needle)
  const ranked: Array<RankedMatch<T>> = []
  for (const [position, candidate] of candidates.entries()) {
    const match = rankCandidate(candidate, loweredNeedle, queryIp)
    if (match === undefined) continue
    ranked.push({
      candidate,
      reason: match.reason,
      rank: match.rank,
      key: options.key?.(candidate) ?? `${candidate.name}\u0000${candidate.ip ?? ''}`,
      position,
    })
  }
  if (ranked.length === 0) return emptyResult(needle, 'no-match')

  const bestRank = Math.min(...ranked.map((match) => match.rank))
  const best = ranked
    .filter((match) => match.rank === bestRank)
    .sort(compareRankedMatches)
  const limit = normalizeLimit(options.limit, best.length)
  const matches = best.slice(0, limit).map(({ candidate, reason }) => ({ candidate, reason }))
  const result: ResourceSearchResult<T> = {
    query: needle,
    state: best.length === 1 ? 'unique' : 'ambiguous',
    fullMatchCount: best.length,
    matches,
  }
  if (best.length === 1) {
    const target = safeTarget(best[0]!.candidate)
    if (target !== undefined) result.resolvedTarget = target
  }
  return result
}

function rankCandidate<T extends ResourceCandidate>(
  candidate: T,
  needle: string,
  queryIp?: string,
): { rank: number; reason: ResourceMatchReason } | undefined {
  const name = candidate.name.trim().toLowerCase()
  const ip = candidate.ip === undefined ? undefined : normalizeIpv4(candidate.ip)
  if (queryIp !== undefined && ip === queryIp) return { rank: 0, reason: 'exact-ip' }
  if (name === needle) return { rank: 0, reason: 'exact-name' }
  if (name.startsWith(needle)) return { rank: 1, reason: 'name-prefix' }
  if (name.includes(needle)) return { rank: 2, reason: 'name-substring' }
  if (ip?.includes(needle)) return { rank: 3, reason: 'ip-substring' }
}

function compareRankedMatches<T extends ResourceCandidate>(
  left: RankedMatch<T>,
  right: RankedMatch<T>,
): number {
  const leftName = left.candidate.name.trim().toLowerCase()
  const rightName = right.candidate.name.trim().toLowerCase()
  if (leftName < rightName) return -1
  if (leftName > rightName) return 1
  const leftIp = left.candidate.ip ?? ''
  const rightIp = right.candidate.ip ?? ''
  if (leftIp < rightIp) return -1
  if (leftIp > rightIp) return 1
  if (left.key < right.key) return -1
  if (left.key > right.key) return 1
  return left.position - right.position
}

function safeTarget(candidate: ResourceCandidate): string | undefined {
  const ip = candidate.ip === undefined ? undefined : normalizeIpv4(candidate.ip)
  if (ip !== undefined) return ip
  const name = candidate.name.trim()
  const malformedIpv4Name = FULL_IPV4_SHAPE_RE.test(name) && normalizeIpv4(name) === undefined
  if (name !== '' && !NUMERIC_RE.test(name) && !malformedIpv4Name) return name
}

function normalizeLimit(limit: number | undefined, fallback: number): number {
  if (limit === undefined || !Number.isFinite(limit)) return fallback
  return Math.max(0, Math.floor(limit))
}

function emptyResult<T extends ResourceCandidate>(
  query: string,
  state: 'invalid' | 'no-match',
): ResourceSearchResult<T> {
  return { query, state, fullMatchCount: 0, matches: [] }
}
