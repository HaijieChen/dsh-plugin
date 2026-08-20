import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { GuiConnect } from './gui-connect.ts'
import type { SessionHub } from './session.ts'
import type { ConfigStore } from './store.ts'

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

export function createTools(hub: SessionHub, store: ConfigStore, gui?: GuiConnect): ToolDefinition[] {
  const list = defineTool({
    name: 'sshx_list',
    description: 'List configured bastion hosts (alias, host, user, keyReady). No key material. Use sshx_connect after sshx_add.',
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
                defaultTarget: { type: 'string' },
                assets: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      name: { type: 'string', required: true },
                      ip: { type: 'string' },
                      index: { type: 'string' },
                    },
                  },
                },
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
          const target = host.defaultTarget ? ` target=${host.defaultTarget}` : ''
          const assets = host.assets?.length ? ` assets=${host.assets.length}` : ''
          return `${host.alias} ${host.user}@${host.host}:${host.port} keyReady=${host.keyReady}${target}${assets}`
        }).join('\n'))
      },
    },
    async execute() {
      return { hosts: store.list().map((entry) => store.summarize(entry)) }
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
        const entry = store.upsert(args)
        return { ok: true, ...store.summarize(entry) }
      } catch (err) {
        return { ok: false, error: errorMessage(err) }
      }
    },
  })

  const connect = defineTool({
    name: 'sshx_connect',
    description: 'Connect through SMS to an Agent-selected target. Resolve deployment hosts from the project pipeline or host group and pass target; missing or unmatched targets return awaiting-host to the Agent. Only SMS prompts the user. Reuses a ready session unless reset is true.',
    timeoutMs: 360000,
    parameters: {
      alias: { type: 'string', required: true, description: 'Bastion alias from sshx_add / sshx_list.' },
      target: { type: 'string', description: 'Agent-selected host name or IP; resolve deployment targets before connecting.' },
      reset: { type: 'boolean', description: 'Close any ready session and run the two-stage handshake again.' },
      discover: { type: 'boolean', description: 'Ignore user@IP and open the bastion menu so all resource hosts can be saved.' },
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
      try {
        const ownerId = requireOwner(exec)
        if (gui !== undefined) {
          return await gui.connect(ownerId, args.alias, {
            target: args.target,
            reset: args.reset,
            discover: args.discover,
            signal: exec.signal,
          })
        }
        return await hub.connect(ownerId, args.alias, {
          target: args.target,
          reset: args.reset,
          discover: args.discover,
          signal: exec.signal,
          agent: exec.agent,
        })
      } catch (err) {
        return { ok: false, alias: args.alias, status: 'closed' as const, error: errorMessage(err) }
      }
    },
  })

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

  return [list, add, connect, execTool, send, read, sessions, close]
}
