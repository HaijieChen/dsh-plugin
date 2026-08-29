import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import {
  defineTool,
  ToolArgsError,
  validateJsonSchemaValue,
  type ToolDefinition,
} from '@deepseek-ai/dsh-tools'
import type { GuiConnect } from './gui-connect.ts'
import {
  isValidResourceQuery,
  searchResources,
  type ResourceMatchReason,
  type ResourceSearchState,
} from './resource-search.ts'
import type { InventoryRefreshResult, SessionHub } from './session.ts'
import {
  DEFAULT_INVENTORY_TTL_MS,
  validateAlias,
  type ConfigStore,
  type InventoryStatus,
} from './store.ts'
import type { AssetProvenance, SessionStatus } from './types.ts'

const STATUS = ['connecting', 'awaiting-sms', 'awaiting-host', 'ready', 'closed'] as const

function text(value: string): ContentBlock[] {
  return [{ type: 'text', text: value }]
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function requireOwner(exec: { agent?: { id: string } }): string {
  const ownerId = exec.agent?.id
  if (ownerId === undefined || ownerId === '') throw new Error('agent-owned session required')
  return ownerId
}

function screenExcerpt(screen: string): string {
  const lines = screen.split(/\r?\n/)
  const clipped = lines.length > 20 ? lines.slice(-20).join('\n') : screen
  return clipped.length > 800 ? clipped.slice(-800) : clipped
}

function withReconnectHint<T extends { ok: boolean; error?: string }>(result: T): T {
  if (result.ok || result.error === undefined) return result
  if (/sshx_connect/.test(result.error)) return result
  if (result.error === 'session not found' || /closed/i.test(result.error)) {
    return { ...result, error: `${result.error} — reconnect with sshx_connect` }
  }
  return result
}

function publicConnectResult(result: {
  ok: boolean
  sessionId?: string
  alias: string
  target?: string
  status: SessionStatus
  error?: string
  screen?: string
  inventoryComplete?: boolean
}): {
  ok: boolean
  sessionId?: string
  alias: string
  target?: string
  status: SessionStatus
  error?: string
  screen?: string
} {
  const value: {
    ok: boolean
    sessionId?: string
    alias: string
    target?: string
    status: SessionStatus
    error?: string
    screen?: string
  } = {
    ok: result.ok,
    alias: result.alias,
    status: result.status,
  }
  if (result.sessionId !== undefined) value.sessionId = result.sessionId
  if (result.target !== undefined) value.target = result.target
  if (result.error !== undefined) value.error = result.error
  if (result.screen !== undefined) value.screen = result.screen
  return value
}

function closeParameters(tool: ToolDefinition): ToolDefinition {
  const parameters = { ...tool.parameters, additionalProperties: false } as const
  return {
    ...tool,
    parameters,
    async execute(args, exec) {
      const violations = validateJsonSchemaValue(parameters, args, 'args')
      if (violations.length > 0) throw new ToolArgsError(violations)
      return tool.execute(args, exec)
    },
  }
}

type AssetSearchStatus = ResourceSearchState
  | 'missing'
  | 'refresh-required'
  | 'reset-required'
  | 'refresh-failed'

interface AssetSearchCandidate {
  name: string
  ip?: string
  provenance?: AssetProvenance
  reason: ResourceMatchReason
}

interface AssetSearchOutput {
  status: AssetSearchStatus
  source: 'cache' | 'refreshed'
  alias: string
  query: string
  freshness: InventoryStatus['freshness']
  fullMatchCount: number
  candidates: AssetSearchCandidate[]
  resolvedTarget?: string
  inventoryRevision?: number
  refreshedAt?: number
  inventoryMutated?: boolean
  resetPerformed?: boolean
  sessionId?: string
  sessionStatus?: SessionStatus
  recovery?: InventoryRefreshResult['recovery']
  errorCode?: InventoryRefreshResult['errorCode'] | 'owner-required'
}

function cachedAssetSearch(
  store: ConfigStore,
  alias: string,
  query: string,
  ttlMs: number,
  requestedLimit?: number,
): AssetSearchOutput {
  const limit = requestedLimit ?? 20
  const base = {
    source: 'cache' as const,
    alias,
    query,
    freshness: 'unknown' as const,
    fullMatchCount: 0,
    candidates: [] as AssetSearchCandidate[],
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) return { ...base, status: 'invalid' }
  if (!isValidResourceQuery(query) || validateAlias(alias) !== undefined) return { ...base, status: 'invalid' }

  const snapshot = store.inventorySnapshot(alias, ttlMs)
  if (snapshot.host === undefined) return { ...base, status: 'missing' }
  const result = searchResources(snapshot.host.assets ?? [], query, {
    limit,
    key: (asset) => `${asset.ip ?? ''}\u0000${asset.name}\u0000${asset.index ?? ''}`,
  })
  const candidates = result.matches.map(({ candidate, reason }) => {
    const mapped: AssetSearchCandidate = {
      name: candidate.name,
      provenance: candidate.provenance,
      reason,
    }
    if (candidate.ip !== undefined) mapped.ip = candidate.ip
    return mapped
  })
  const common = {
    ...base,
    freshness: snapshot.status.freshness,
    fullMatchCount: result.fullMatchCount,
    candidates,
    ...(snapshot.status.revision === undefined ? {} : { inventoryRevision: snapshot.status.revision }),
  }
  const unique = result.state === 'unique' && result.resolvedTarget !== undefined
  const uniqueMatch = result.matches[0]
  const uniqueProvenance = uniqueMatch?.candidate.provenance
  const preservedHint = unique
    && (uniqueMatch?.reason === 'exact-name' || uniqueMatch?.reason === 'exact-ip')
    && (uniqueProvenance === 'operator-managed' || uniqueProvenance === 'legacy-preserved')
  if (snapshot.status.freshness !== 'fresh' && !preservedHint) {
    return { ...common, status: 'refresh-required' }
  }
  if (result.state === 'no-match') return { ...common, status: 'no-match' }
  if (result.state === 'ambiguous') return { ...common, status: 'ambiguous' }
  if (!unique) {
    return { ...common, status: 'no-match', fullMatchCount: 0, candidates: [] }
  }
  return { ...common, status: 'unique', resolvedTarget: result.resolvedTarget }
}

function withoutResolvedTarget(output: AssetSearchOutput): AssetSearchOutput {
  const { resolvedTarget: _resolvedTarget, ...safe } = output
  return safe
}

function withRefreshResult(
  cached: AssetSearchOutput,
  refresh: InventoryRefreshResult,
): AssetSearchOutput {
  const safe = withoutResolvedTarget(cached)
  const live = refresh.session === undefined
    ? {}
    : { sessionId: refresh.session.sessionId, sessionStatus: refresh.session.status }
  if (refresh.kind === 'reset-required') {
    return {
      ...safe,
      status: 'reset-required',
      inventoryMutated: false,
      resetPerformed: false,
      ...live,
      recovery: refresh.recovery,
    }
  }
  return {
    ...safe,
    status: 'refresh-failed',
    inventoryMutated: false,
    resetPerformed: refresh.resetPerformed,
    ...live,
    recovery: refresh.recovery,
    errorCode: refresh.errorCode ?? 'internal-error',
  }
}

export function createTools(
  hub: SessionHub,
  store: ConfigStore,
  gui?: GuiConnect,
  options?: { inventoryTtlMs?: number },
): ToolDefinition[] {
  const inventoryTtlMs = options?.inventoryTtlMs ?? DEFAULT_INVENTORY_TTL_MS
  const list = defineTool({
    name: 'sshx_list',
    description: 'List configured bastion hosts and aggregate inventory state. No resource candidates or key material. Use sshx_search_assets to resolve a resource before sshx_connect.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          hosts: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                alias: { type: 'string', required: true },
                host: { type: 'string', required: true },
                port: { type: 'integer', required: true },
                user: { type: 'string', required: true },
                keyReady: { type: 'boolean', required: true },
                resourceCount: { type: 'integer', required: true },
                inventoryFreshness: { type: 'string', enum: ['fresh', 'stale', 'unknown'], required: true },
                inventoryRevision: { type: 'integer' },
                createdAt: { type: 'integer', required: true },
                updatedAt: { type: 'integer', required: true },
              },
            },
          },
        },
      },
      render(_args, value) {
        const hosts = value.hosts
        if (hosts.length === 0) return text('no hosts configured')
        return text(hosts.map((host) => {
          return `${host.alias} ${host.user}@${host.host}:${host.port} keyReady=${host.keyReady} resources=${host.resourceCount} inventory=${host.inventoryFreshness}`
        }).join('\n'))
      },
    },
    async execute() {
      return {
        hosts: store.list().map((entry) => {
          const summary = store.summarize(entry)
          const inventory = store.inventorySnapshot(entry.alias, inventoryTtlMs).status
          return {
            alias: summary.alias,
            host: summary.host,
            port: summary.port,
            user: summary.user,
            keyReady: summary.keyReady,
            resourceCount: entry.assets?.length ?? 0,
            inventoryFreshness: inventory.freshness,
            ...(inventory.revision === undefined ? {} : { inventoryRevision: inventory.revision }),
            createdAt: summary.createdAt,
            updatedAt: summary.updatedAt,
          }
        }),
      }
    },
  })

  const add = defineTool({
    name: 'sshx_add',
    description: 'Add or update a bastion host (alias, host, user; optional keyPath, port, passphrase, defaultTarget). Omit keyPath to use ssh-agent and default ~/.ssh identities.',
    parameters: {
      alias: { type: 'string', required: true, description: 'Stable alias used by sshx_connect / sshx_exec.' },
      host: { type: 'string', required: true, description: 'Bastion hostname or IP.' },
      user: { type: 'string', required: true, description: 'SSH user.' },
      keyPath: { type: 'string', description: 'Optional private key path. Omit to use ssh-agent / default identities like the terminal ssh command.' },
      port: { type: 'integer', description: 'SSH port (default 60022).' },
      passphrase: { type: 'string', description: 'Passphrase for an encrypted private key. Never rendered.' },
      defaultTarget: { type: 'string', description: 'Informational sidebar hint; sshx_connect still requires an Agent-selected target.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          alias: { type: 'string' },
          host: { type: 'string' },
          port: { type: 'integer' },
          user: { type: 'string' },
          keyReady: { type: 'boolean' },
          defaultTarget: { type: 'string' },
          createdAt: { type: 'integer' },
          updatedAt: { type: 'integer' },
          error: { type: 'string' },
        },
      },
      render(_args, value) {
        if (!value.ok) return text(`add failed: ${value.error ?? 'unknown error'}`)
        return text(`added ${value.alias ?? ''} keyReady=${value.keyReady === true}`)
      },
    },
    async execute(args) {
      try {
        const summary = store.summarize(store.upsert(args))
        return {
          ok: true,
          alias: summary.alias,
          host: summary.host,
          port: summary.port,
          user: summary.user,
          keyReady: summary.keyReady,
          defaultTarget: summary.defaultTarget,
          createdAt: summary.createdAt,
          updatedAt: summary.updatedAt,
        }
      } catch (err) {
        return { ok: false, error: errorMessage(err) }
      }
    },
  })

  const search = closeParameters(defineTool({
    name: 'sshx_search_assets',
    description: 'Search cached bastion resource machines by alias and non-empty name/IP query. Cache-only by default (no owner, network, or MFA). Set refresh=true only when an explicit authoritative refresh is required; reset=true acknowledges a prior reset-required result.',
    timeoutMs: 1200000,
    parameters: {
      alias: { type: 'string', required: true, description: 'Configured bastion alias.' },
      query: { type: 'string', required: true, description: 'Non-empty resource name or canonical IPv4 query.' },
      limit: { type: 'integer', description: 'Displayed best-tier candidates, 1..50 (default 20). Does not change uniqueness.' },
      refresh: { type: 'boolean', description: 'Explicitly refresh the authoritative inventory over SSH/MFA before returning search results.' },
      reset: { type: 'boolean', description: 'Acknowledge reset-required and replace only this conversation owner’s ready session for the alias.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: {
            type: 'string',
            enum: ['invalid', 'missing', 'refresh-required', 'no-match', 'unique', 'ambiguous', 'reset-required', 'refresh-failed'],
            required: true,
          },
          source: { type: 'string', enum: ['cache', 'refreshed'], required: true },
          alias: { type: 'string', required: true },
          query: { type: 'string', required: true },
          freshness: { type: 'string', enum: ['fresh', 'stale', 'unknown'], required: true },
          fullMatchCount: { type: 'integer', required: true },
          candidates: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                name: { type: 'string', required: true },
                ip: { type: 'string' },
                provenance: {
                  type: 'string',
                  enum: ['operator-managed', 'discovered', 'observed', 'legacy-preserved'],
                },
                reason: {
                  type: 'string',
                  enum: ['exact-ip', 'exact-name', 'name-prefix', 'name-substring', 'ip-substring'],
                  required: true,
                },
              },
            },
          },
          resolvedTarget: { type: 'string' },
          inventoryRevision: { type: 'integer' },
          refreshedAt: { type: 'integer' },
          inventoryMutated: { type: 'boolean' },
          resetPerformed: { type: 'boolean' },
          sessionId: { type: 'string' },
          sessionStatus: { type: 'string', enum: [...STATUS] },
          recovery: { type: 'string', enum: ['acknowledge-reset', 'connect', 'retry-refresh'] },
          errorCode: {
            type: 'string',
            enum: [
              'owner-required', 'alias-not-found', 'alias-busy', 'cancelled', 'timed-out',
              'remote-closed', 'connect-failed', 'incomplete', 'commit-rejected',
              'persistence-failed', 'internal-error',
            ],
          },
        },
      },
      render(_args, value) {
        if (value.status === 'unique') return text(`unique ${value.resolvedTarget ?? value.candidates[0]?.name ?? ''}`)
        if (value.status === 'ambiguous') return text(`ambiguous ${value.fullMatchCount} best-tier matches`)
        if (value.status === 'no-match') return text('no matching resource')
        if (value.status === 'refresh-required') return text(`refresh required (${value.freshness})`)
        if (value.status === 'reset-required') return text('reset required; call again with refresh=true reset=true')
        if (value.status === 'missing') return text(`alias not found: ${value.alias}`)
        if (value.status === 'invalid') return text('invalid bastion alias, resource query, or limit')
        return text(`refresh failed: ${value.errorCode ?? 'internal-error'}`)
      },
    },
    async execute(args, exec) {
      const cached = cachedAssetSearch(store, args.alias, args.query, inventoryTtlMs, args.limit)
      if (args.refresh !== true || cached.status === 'invalid' || cached.status === 'missing') return cached
      const ownerId = exec.agent?.id
      if (ownerId === undefined || ownerId === '') {
        return {
          ...withoutResolvedTarget(cached),
          status: 'refresh-failed' as const,
          inventoryMutated: false,
          resetPerformed: false,
          recovery: 'retry-refresh' as const,
          errorCode: 'owner-required' as const,
        }
      }
      const refresh = gui === undefined
        ? await hub.refreshInventory(ownerId, args.alias, {
          reset: args.reset,
          signal: exec.signal,
          agent: exec.agent,
        })
        : await gui.refreshInventory(ownerId, args.alias, {
          reset: args.reset,
          signal: exec.signal,
        })
      if (!refresh.ok) return withRefreshResult(cached, refresh)
      const searched = cachedAssetSearch(store, args.alias, args.query, inventoryTtlMs, args.limit)
      return {
        ...searched,
        source: 'refreshed' as const,
        inventoryMutated: true,
        resetPerformed: refresh.resetPerformed,
        sessionId: refresh.session?.sessionId,
        sessionStatus: refresh.session?.status,
        ...(searched.status === 'unique' && searched.resolvedTarget !== undefined
          ? { recovery: refresh.recovery }
          : {}),
        inventoryRevision: refresh.inventory?.revision ?? searched.inventoryRevision,
        refreshedAt: refresh.inventory?.committedAt,
      }
    },
  }))

  const connect = closeParameters(defineTool({
    name: 'sshx_connect',
    description: 'Connect to an exact Agent-selected resource target, normally resolved by sshx_search_assets. Cached shortcuts are revalidated and otherwise use the live host menu. Only SMS prompts the user; never ask the human to choose a resource. Reuses a ready session unless reset is true.',
    timeoutMs: 360000,
    parameters: {
      alias: { type: 'string', required: true, description: 'Bastion alias from sshx_add / sshx_list.' },
      target: { type: 'string', required: true, description: 'Exact Agent-selected host name or IP returned by sshx_search_assets.' },
      reset: { type: 'boolean', description: 'Close any ready session and run the two-stage handshake again.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          sessionId: { type: 'string' },
          alias: { type: 'string', required: true },
          target: { type: 'string' },
          status: { type: 'string', enum: [...STATUS], required: true },
          error: { type: 'string' },
          screen: { type: 'string' },
        },
      },
      render(_args, value) {
        if (!value.ok) {
          const reason = value.error
            ?? (value.status === 'awaiting-host' ? 'host menu not parsed' : 'unknown error')
          const screen = value.screen ? `\n${screenExcerpt(value.screen)}` : ''
          return text(`connect failed: ${reason}${screen}`)
        }
        const target = value.target ? ` ${value.target}` : ''
        return text(`connected ${value.alias} ${value.status}${target}`)
      },
    },
    async execute(args, exec) {
      const target = args.target.trim()
      if (target === '') throw new ToolArgsError(['args.target must be a non-empty string'])
      try {
        const ownerId = requireOwner(exec)
        if (gui !== undefined) {
          return publicConnectResult(await gui.connect(ownerId, args.alias, {
            target,
            reset: args.reset,
            signal: exec.signal,
          }))
        }
        return publicConnectResult(await hub.connect(ownerId, args.alias, {
          target,
          reset: args.reset,
          signal: exec.signal,
          agent: exec.agent,
        }))
      } catch (err) {
        return { ok: false, alias: args.alias, status: 'closed' as const, error: errorMessage(err) }
      }
    },
  }))

  const execTool = defineTool({
    name: 'sshx_exec',
    description: 'Run one command on a ready PTY session owned by this conversation (alias or sessionId). Reads until the next shell prompt.',
    parameters: {
      alias: { type: 'string', description: 'Bastion alias when it has a single ready session.' },
      sessionId: { type: 'string', description: 'Exact session id from sshx_connect / sshx_sessions.' },
      command: { type: 'string', required: true, description: 'Command written to the PTY, followed by a newline.' },
      timeoutMs: { type: 'integer', description: 'Timeout in milliseconds (default 60000).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          timedOut: { type: 'boolean', required: true },
          stdout: { type: 'string', required: true },
          exitHint: { type: 'string' },
          error: { type: 'string' },
        },
      },
      render(_args, value) {
        const parts: string[] = []
        if (value.timedOut) parts.push('[timed out]')
        if (value.stdout !== '') parts.push(value.stdout)
        if (value.error !== undefined) parts.push(`error: ${value.error}`)
        return text(parts.join('\n') || (value.ok ? 'ok' : 'failed'))
      },
    },
    async execute(args, exec) {
      try {
        const ownerId = requireOwner(exec)
        const result = await hub.exec(
          ownerId,
          { alias: args.alias, sessionId: args.sessionId },
          args.command,
          args.timeoutMs,
          exec.signal,
        )
        return withReconnectHint(result)
      } catch (err) {
        return { ok: false, timedOut: false, stdout: '', error: errorMessage(err) }
      }
    },
  })

  const send = defineTool({
    name: 'sshx_send',
    description: 'Write raw data to a live session. Handshake send may wait for the next prompt.',
    parameters: {
      alias: { type: 'string', description: 'Bastion alias when it has a single session.' },
      sessionId: { type: 'string', description: 'Exact session id.' },
      data: { type: 'string', required: true, description: 'Raw bytes to write to the PTY.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          error: { type: 'string' },
        },
      },
      render(_args, value) {
        return text(value.ok ? 'sent' : `send failed: ${value.error ?? 'unknown error'}`)
      },
    },
    async execute(args, exec) {
      try {
        const ownerId = requireOwner(exec)
        return withReconnectHint(await hub.send(
          ownerId,
          { alias: args.alias, sessionId: args.sessionId },
          args.data,
          exec.signal,
        ))
      } catch (err) {
        return { ok: false, error: errorMessage(err) }
      }
    },
  })

  const read = defineTool({
    name: 'sshx_read',
    description: 'Read output since the last exec/read on a live session.',
    parameters: {
      alias: { type: 'string', description: 'Bastion alias when it has a single session.' },
      sessionId: { type: 'string', description: 'Exact session id.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          stdout: { type: 'string', required: true },
          error: { type: 'string' },
        },
      },
      render(_args, value) {
        if (!value.ok) return text(`read failed: ${value.error ?? 'unknown error'}`)
        return text(value.stdout === '' ? '(no new output)' : value.stdout)
      },
    },
    async execute(args, exec) {
      try {
        const ownerId = requireOwner(exec)
        return withReconnectHint(await hub.read(
          ownerId,
          { alias: args.alias, sessionId: args.sessionId },
          exec.signal,
        ))
      } catch (err) {
        return { ok: false, stdout: '', error: errorMessage(err) }
      }
    },
  })

  const sessions = defineTool({
    name: 'sshx_sessions',
    description: 'List live interactive sessions owned by this conversation (id, alias, status, target). Never includes SMS codes.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          sessions: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                sessionId: { type: 'string', required: true },
                alias: { type: 'string', required: true },
                status: { type: 'string', enum: [...STATUS], required: true },
                target: { type: 'string' },
                lastError: { type: 'string' },
              },
            },
          },
          error: { type: 'string' },
        },
      },
      render(_args, value) {
        if (value.error !== undefined) return text(`sessions failed: ${value.error}`)
        if (value.sessions.length === 0) return text('no sessions')
        return text(value.sessions.map((session) => {
          const target = session.target ? ` ${session.target}` : ''
          return `${session.sessionId} ${session.alias} ${session.status}${target}`
        }).join('\n'))
      },
    },
    async execute(_args, exec) {
      try {
        return { sessions: hub.list(requireOwner(exec)) }
      } catch (err) {
        return { sessions: [], error: errorMessage(err) }
      }
    },
  })

  const close = defineTool({
    name: 'sshx_close',
    description: 'Close one session by sessionId, every session for an alias, or all sessions owned by this conversation.',
    parameters: {
      alias: { type: 'string', description: 'Close every session for this alias.' },
      sessionId: { type: 'string', description: 'Close this exact session.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          closed: { type: 'integer', required: true },
          error: { type: 'string' },
        },
      },
      render(_args, value) {
        if (value.error !== undefined) return text(`close failed: ${value.error}`)
        return text(`closed ${value.closed} session(s)`)
      },
    },
    async execute(args, exec) {
      try {
        return hub.close(requireOwner(exec), { alias: args.alias, sessionId: args.sessionId })
      } catch (err) {
        return { ok: false, closed: 0, error: errorMessage(err) }
      }
    },
  })

  return [list, add, search, connect, execTool, send, read, sessions, close]
}
