export interface HostSummary {
  alias: string
  host: string
  port: number
  user: string
  keyPath: string
  keyReady: boolean
  hasPassphrase: boolean
  defaultTarget?: string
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
