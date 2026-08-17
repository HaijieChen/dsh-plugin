import type { CodexAuthEntry } from './types.ts'

export const DEFAULT_AUTH_PATH = `${process.env['CODEX_HOME'] ?? `${process.env['HOME'] ?? ''}/.codex`}/auth.json`
export const DEFAULT_TOKEN_URL = 'https://auth.openai.com/oauth/token'
const REFRESH_SKEW_MS = 60_000
const DEFAULT_TOKEN_TTL_MS = 8 * 24 * 60 * 60 * 1000

export type AuthKind =
  | { kind: 'logged-out' }
  | { kind: 'ready'; entry: CodexAuthEntry }

export function pickCodexEntry(document: unknown): CodexAuthEntry | null {
  if (!isRecord(document)) return null
  const tokens = isRecord(document['tokens']) ? document['tokens'] : document
  const accessToken = stringOrNull(tokens['access_token'])
  if (accessToken === null) return null
  return {
    accessToken,
    refreshToken: stringOrNull(tokens['refresh_token']),
    accountId: stringOrNull(tokens['account_id']),
    lastRefresh: stringOrNull(document['last_refresh']),
    email: stringOrNull(document['email']),
    raw: document,
  }
}

export function tokenNeedsRefresh(entry: CodexAuthEntry, now: number, skewMs = REFRESH_SKEW_MS): boolean {
  if (entry.refreshToken === null) return false
  const last = entry.lastRefresh === null ? Number.NaN : Date.parse(entry.lastRefresh)
  if (!Number.isFinite(last)) return false
  return last + DEFAULT_TOKEN_TTL_MS - now <= skewMs
}

export async function loadCodexAuth(
  authPath = DEFAULT_AUTH_PATH,
  readText: (path: string) => Promise<string | undefined> = defaultReadText,
): Promise<AuthKind> {
  const text = await readText(authPath)
  if (text === undefined) return { kind: 'logged-out' }
  try {
    const entry = pickCodexEntry(JSON.parse(text) as unknown)
    if (entry === null) return { kind: 'logged-out' }
    return { kind: 'ready', entry }
  } catch {
    return { kind: 'logged-out' }
  }
}

export interface RefreshDeps {
  now: () => number
  authPath: string
  document: Record<string, unknown>
  fetchImpl: typeof fetch
  writeJson: (path: string, json: unknown, mode: number) => Promise<void>
}

export async function refreshCodexAuth(entry: CodexAuthEntry, deps: RefreshDeps): Promise<CodexAuthEntry> {
  if (entry.refreshToken === null) throw new Error('missing refresh token')
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: entry.refreshToken,
    client_id: 'app_EMoamEEZ73f0CkXaXp7hrann',
  })
  const response = await deps.fetchImpl(DEFAULT_TOKEN_URL, {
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
  const nowIso = new Date(deps.now()).toISOString()
  const nextTokens = {
    ...(isRecord(deps.document['tokens']) ? deps.document['tokens'] : {}),
    access_token: payload['access_token'],
    ...(typeof payload['refresh_token'] === 'string' ? { refresh_token: payload['refresh_token'] } : {}),
  }
  const nextDocument = {
    ...deps.document,
    tokens: nextTokens,
    last_refresh: nowIso,
  }
  const next: CodexAuthEntry = {
    ...entry,
    accessToken: payload['access_token'],
    refreshToken: typeof payload['refresh_token'] === 'string' ? payload['refresh_token'] : entry.refreshToken,
    lastRefresh: nowIso,
    raw: nextDocument,
  }
  await deps.writeJson(deps.authPath, nextDocument, 0o600)
  return next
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}
