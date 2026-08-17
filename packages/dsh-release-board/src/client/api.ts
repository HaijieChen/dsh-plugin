import type { EnvAction, ItemType, ReleaseFile } from '../types.ts'

export const API_PREFIX = '/plugins/dsh-release-board'

export interface Snapshot {
  storePath: string
  file: ReleaseFile
}

export interface CreateItemInput {
  envId: string
  type: ItemType
  title: string
  note?: string
  statement?: string
  database?: string
  key?: string
  value?: string
  action?: EnvAction
  detail?: string
}

export interface UpdateItemInput {
  title?: string
  note?: string
  statement?: string
  database?: string
  key?: string
  value?: string
  action?: EnvAction
  detail?: string
}

export class ReleaseApiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReleaseApiError'
  }
}

function requestHeaders(workspace: string | undefined, hasBody: boolean): HeadersInit {
  const headers: Record<string, string> = { accept: 'application/json' }
  if (hasBody) headers['content-type'] = 'application/json'
  if (workspace) headers['x-dsh-workspace'] = workspace
  return headers
}

async function request(path: string, init: {
  method: string
  workspace?: string
  body?: unknown
}): Promise<Snapshot> {
  const hasBody = init.body !== undefined
  const response = await fetch(`${API_PREFIX}${path}`, {
    method: init.method,
    credentials: 'same-origin',
    headers: requestHeaders(init.workspace, hasBody),
    body: hasBody ? JSON.stringify(init.body) : undefined,
  })
  let value: unknown
  try {
    value = await response.json()
  } catch {
    throw new ReleaseApiError(`HTTP ${response.status}`)
  }
  if (!response.ok) {
    const message = typeof value === 'object' && value !== null && 'error' in value && typeof value.error === 'string'
      ? value.error
      : `HTTP ${response.status}`
    throw new ReleaseApiError(message)
  }
  return value as Snapshot
}

export function fetchSnapshot(workspace?: string): Promise<Snapshot> {
  return request('/snapshot', { method: 'GET', workspace })
}

export function createEnv(name: string, workspace?: string): Promise<Snapshot> {
  return request('/envs', { method: 'POST', workspace, body: { name } })
}

export function renameEnv(id: string, name: string, workspace?: string): Promise<Snapshot> {
  return request(`/envs/${encodeURIComponent(id)}`, { method: 'PATCH', workspace, body: { name } })
}

export function deleteEnv(id: string, workspace?: string): Promise<Snapshot> {
  return request(`/envs/${encodeURIComponent(id)}`, { method: 'DELETE', workspace })
}

export function createItem(input: CreateItemInput, workspace?: string): Promise<Snapshot> {
  return request('/items', { method: 'POST', workspace, body: input })
}

export function updateItem(id: string, input: UpdateItemInput, workspace?: string): Promise<Snapshot> {
  return request(`/items/${encodeURIComponent(id)}`, { method: 'PATCH', workspace, body: input })
}

export function archiveItem(id: string, workspace?: string): Promise<Snapshot> {
  return request(`/items/${encodeURIComponent(id)}/archive`, { method: 'POST', workspace, body: {} })
}

export function reopenItem(id: string, workspace?: string): Promise<Snapshot> {
  return request(`/items/${encodeURIComponent(id)}/reopen`, { method: 'POST', workspace, body: {} })
}
