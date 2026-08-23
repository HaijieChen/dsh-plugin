export interface HostSummary {
  alias: string
  host: string
  port: number
  user: string
  keyPath: string
  keyReady: boolean
  hasPassphrase: boolean
  defaultTarget?: string
  assets?: Array<{
    name: string
    ip?: string
    index?: string
    provenance?: 'operator-managed' | 'discovered' | 'observed' | 'legacy-preserved'
  }>
  inventory?: {
    revision: number
    refreshGeneration: number
    committedGeneration?: number
    committedAt?: number
  }
  createdAt: number
  updatedAt: number
}

export interface HostWriteInput {
  host: string
  user: string
  keyPath?: string
  port?: number
  passphrase?: string
  defaultTarget?: string
}

const BASE = '/plugins/dsh-ssh-interact/hosts'

export class ApiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ApiError'
  }
}

async function readJson<T>(response: Response): Promise<T> {
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new ApiError(`HTTP ${response.status}: invalid JSON`)
  }
  if (!response.ok) {
    const message = typeof body === 'object' && body !== null && typeof (body as { error?: unknown }).error === 'string'
      ? (body as { error: string }).error
      : `HTTP ${response.status}`
    throw new ApiError(message)
  }
  return body as T
}

export async function listHosts(): Promise<HostSummary[]> {
  const body = await readJson<{ hosts: HostSummary[] }>(await fetch(BASE))
  return body.hosts
}

export async function upsertHost(alias: string, input: HostWriteInput): Promise<HostSummary> {
  const body = await readJson<{ host: HostSummary }>(await fetch(`${BASE}/${encodeURIComponent(alias)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  }))
  return body.host
}

export async function deleteHost(alias: string): Promise<void> {
  await readJson<{ ok: boolean }>(await fetch(`${BASE}/${encodeURIComponent(alias)}`, { method: 'DELETE' }))
}

export async function addAsset(alias: string, asset: { name: string; ip?: string }): Promise<HostSummary> {
  const body = await readJson<{ host: HostSummary }>(await fetch(`${BASE}/${encodeURIComponent(alias)}/assets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(asset),
  }))
  return body.host
}

export async function setDefaultTarget(alias: string, target: string): Promise<HostSummary> {
  const body = await readJson<{ host: HostSummary }>(await fetch(`${BASE}/${encodeURIComponent(alias)}/default`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ target }),
  }))
  return body.host
}

export interface LiveSnapshot {
  alias?: string
  status: string
  sessionId?: string
  target?: string
  error?: string
  prompt?: { kind: 'sms'; detail: string }
}

const LIVE = '/plugins/dsh-ssh-interact/live'

function livePath(ownerId: string, action = ''): string {
  return `${LIVE}${action}?owner=${encodeURIComponent(ownerId)}`
}

export async function liveStatus(ownerId: string): Promise<LiveSnapshot> {
  return readJson<LiveSnapshot>(await fetch(livePath(ownerId)))
}

export async function liveAnswer(ownerId: string, value: string): Promise<LiveSnapshot> {
  return readJson<LiveSnapshot>(await fetch(livePath(ownerId, '/answer'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ value }),
  }))
}

export async function liveClose(ownerId: string): Promise<LiveSnapshot> {
  return readJson<LiveSnapshot>(await fetch(livePath(ownerId, '/close'), { method: 'POST' }))
}
