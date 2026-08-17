import { isTeamPrincipal } from './parse.ts'
import type { GrokAuthEntry } from './types.ts'

export const DEFAULT_AUTH_PATH = `${process.env['GROK_HOME'] ?? `${process.env['HOME'] ?? ''}/.grok`}/auth.json`
export const DEFAULT_ISSUER = 'https://auth.x.ai'

export type AuthKind =
  | { kind: 'logged-out' }
  | { kind: 'team'; entry: GrokAuthEntry }
  | { kind: 'ready'; entry: GrokAuthEntry }

export function pickSuperGrokEntry(document: unknown): GrokAuthEntry | null {
  if (!isRecord(document)) return null
  const keys = Object.keys(document).sort((left, right) => scoreKey(right) - scoreKey(left))
  for (const recordKey of keys) {
    const raw = document[recordKey]
    if (!isRecord(raw)) continue
    const key = typeof raw['key'] === 'string' && raw['key'].length > 0 ? raw['key'] : null
    if (key === null) continue
    return {
      recordKey,
      key,
      refreshToken: stringOrNull(raw['refresh_token']),
      expiresAt: stringOrNull(raw['expires_at']),
      email: stringOrNull(raw['email']),
      principalType: stringOrNull(raw['principal_type']),
      oidcIssuer: stringOrNull(raw['oidc_issuer']) ?? DEFAULT_ISSUER,
      oidcClientId: stringOrNull(raw['oidc_client_id']),
      raw,
    }
  }
  return null
}

const REFRESH_SKEW_MS = 60_000

export function tokenNeedsRefresh(entry: GrokAuthEntry, now: number, skewMs = REFRESH_SKEW_MS): boolean {
  if (entry.refreshToken === null || entry.expiresAt === null) return false
  const expiresAt = Date.parse(entry.expiresAt)
  if (!Number.isFinite(expiresAt)) return false
  return expiresAt - now <= skewMs
}

export async function loadGrokAuth(
  authPath = DEFAULT_AUTH_PATH,
  readText: (path: string) => Promise<string | undefined> = defaultReadText,
): Promise<AuthKind> {
  const text = await readText(authPath)
  if (text === undefined) return { kind: 'logged-out' }
  let document: unknown
  try {
    document = JSON.parse(text) as unknown
  } catch {
    return { kind: 'logged-out' }
  }
  const entry = pickSuperGrokEntry(document)
  if (entry === null) return { kind: 'logged-out' }
  if (isTeamPrincipal(entry.raw)) return { kind: 'team', entry }
  return { kind: 'ready', entry }
}

export interface RefreshDeps {
  now: () => number
  authPath: string
  document: Record<string, unknown>
  fetchImpl: typeof fetch
  writeJson: (path: string, json: unknown, mode: number) => Promise<void>
}

export async function refreshGrokAuth(entry: GrokAuthEntry, deps: RefreshDeps): Promise<GrokAuthEntry> {
  if (entry.refreshToken === null) throw new Error('missing refresh token')
  const tokenUrl = await resolveTokenEndpoint(entry.oidcIssuer, deps.fetchImpl)
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: entry.refreshToken,
    ...(entry.oidcClientId === null ? {} : { client_id: entry.oidcClientId }),
  })
  const response = await deps.fetchImpl(tokenUrl, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/x-www-form-urlencoded',
    },
    body,
  })
  if (!response.ok) throw new Error(`refresh failed (HTTP ${response.status})`)
  const payload = await response.json() as unknown
  if (!isRecord(payload) || typeof payload['access_token'] !== 'string') {
    throw new Error('refresh response changed')
  }
  const expiresIn = typeof payload['expires_in'] === 'number' ? payload['expires_in'] : 3600
  const next: GrokAuthEntry = {
    ...entry,
    key: payload['access_token'],
    refreshToken: typeof payload['refresh_token'] === 'string' ? payload['refresh_token'] : entry.refreshToken,
    expiresAt: new Date(deps.now() + expiresIn * 1000).toISOString(),
    raw: {
      ...entry.raw,
      key: payload['access_token'],
      expires_at: new Date(deps.now() + expiresIn * 1000).toISOString(),
      ...(typeof payload['refresh_token'] === 'string' ? { refresh_token: payload['refresh_token'] } : {}),
    },
  }
  const nextDocument = { ...deps.document, [entry.recordKey]: next.raw }
  await deps.writeJson(deps.authPath, nextDocument, 0o600)
  return next
}

async function resolveTokenEndpoint(issuer: string, fetchImpl: typeof fetch): Promise<string> {
  const fallback = `${issuer.replace(/\/$/, '')}/oauth/token`
  try {
    const response = await fetchImpl(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`, {
      headers: { accept: 'application/json' },
    })
    if (!response.ok) return fallback
    const payload = await response.json() as unknown
    if (isRecord(payload) && typeof payload['token_endpoint'] === 'string') return payload['token_endpoint']
  } catch {
    return fallback
  }
  return fallback
}

async function defaultReadText(path: string): Promise<string | undefined> {
  const { readFile } = await import('node:fs/promises')
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

function scoreKey(key: string): number {
  if (key.startsWith('https://auth.x.ai::')) return 2
  if (key.includes('auth.x.ai')) return 1
  return 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}
