import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Client as SshClient, ConnectConfig, Prompt } from 'ssh2'
import { classifyPrompt } from './prompt.ts'
import type { SessionIo } from './session.ts'
import { expandHome } from './store.ts'
import type { InteractHost } from './types.ts'

const { Client } = createRequire(import.meta.url)('ssh2') as {
  Client: typeof SshClient
}

const DEFAULT_READY_TIMEOUT_MS = 15_000
const DEFAULT_SMS_TIMEOUT_MS = 180_000

const DEFAULT_IDENTITIES = ['~/.ssh/id_ed25519', '~/.ssh/id_rsa', '~/.ssh/id_ecdsa', '~/.ssh/id_dsa']

function firstExistingIdentity(): string | undefined {
  for (const candidate of DEFAULT_IDENTITIES) {
    const path = expandHome(candidate)
    if (existsSync(path)) return path
  }
  return undefined
}

function buildConnectConfig(
  host: InteractHost,
  readyTimeout = DEFAULT_READY_TIMEOUT_MS,
): ConnectConfig {
  const config: ConnectConfig = {
    host: host.host,
    port: host.port,
    username: host.user,
    readyTimeout,
    keepaliveInterval: 15_000,
    tryKeyboard: true,
  }
  const agent = process.env.SSH_AUTH_SOCK
  if (agent !== undefined && agent !== '') config.agent = agent
  if (host.keyPath !== undefined && host.keyPath !== '') {
    config.privateKey = readFileSync(expandHome(host.keyPath))
    if (host.passphrase !== undefined) config.passphrase = host.passphrase
  } else {
    const fallback = firstExistingIdentity()
    if (fallback !== undefined) config.privateKey = readFileSync(fallback)
  }
  return config
}

export function openPtySession(
  host: InteractHost,
  hooks?: {
    onKeyboardInteractive?: (prompts: string[], signal?: AbortSignal) => Promise<string[]>
    signal?: AbortSignal
    smsTimeoutMs?: number
  },
): Promise<SessionIo> {
  return new Promise((resolve, reject) => {
    const client = new Client()
    const signal = hooks?.signal
    let settled = false
    let remoteClose: (() => void) | undefined

    const fail = (err: unknown) => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      try {
        client.end()
      } catch {
        // ignore
      }
      reject(err instanceof Error ? err : new Error(String(err)))
    }

    const onAbort = () => {
      fail(abortError(signal))
    }

    if (signal?.aborted) {
      fail(abortError(signal))
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    const notifyRemoteClose = () => {
      remoteClose?.()
    }

    const bumpReadyTimeout = (ms: number) => {
      const timed = client as SshClient & { _readyTimeout?: ReturnType<typeof setTimeout> }
      if (timed._readyTimeout !== undefined) clearTimeout(timed._readyTimeout)
      timed._readyTimeout = setTimeout(() => {
        fail(new Error('Timed out while waiting for handshake'))
      }, ms)
    }

    client.on('keyboard-interactive', (_name, _instructions, _lang, prompts: Prompt[], finish) => {
      bumpReadyTimeout(DEFAULT_READY_TIMEOUT_MS + (hooks?.smsTimeoutMs ?? DEFAULT_SMS_TIMEOUT_MS))
      const texts = prompts.map((prompt) => prompt.prompt)
      const sms = texts.some((text) => {
        const kind = classifyPrompt(text)
        return kind === 'sms' || kind === 'sms-retry'
      })
      const hook = hooks?.onKeyboardInteractive
      if (sms && hook) {
        hook(texts, signal).then((answers) => {
          if (settled) return
          finish(answers)
        }, fail)
        return
      }
      fail(new Error(`unsupported keyboard-interactive prompt: ${texts.join(' / ')}`))
    })

    client.on('ready', () => {
      client.shell({ term: 'xterm', cols: 200, rows: 40 }, (err, stream) => {
        if (err) {
          fail(err)
          return
        }
        let buffer = ''
        stream.on('data', (chunk: Buffer | string) => {
          buffer += chunk.toString()
        })
        stream.on('error', (streamErr: Error) => {
          if (!settled) fail(streamErr)
          else notifyRemoteClose()
        })
        stream.on('close', () => {
          if (settled) notifyRemoteClose()
        })
        stream.on('end', () => {
          if (settled) notifyRemoteClose()
        })
        if (settled) return
        settled = true
        signal?.removeEventListener('abort', onAbort)
        resolve({
          write(data: string) {
            stream.write(data)
          },
          readSince(offset: number) {
            return buffer.slice(offset)
          },
          close() {
            try {
              stream.end()
            } catch {
              // ignore
            }
            try {
              client.end()
            } catch {
              // ignore
            }
          },
          onClose(handler) {
            remoteClose = handler
          },
        })
      })
    })

    client.on('error', (err) => {
      if (!settled) fail(err)
      else notifyRemoteClose()
    })
    client.on('close', () => {
      if (!settled) {
        fail(new Error('SSH connection closed before ready'))
        return
      }
      notifyRemoteClose()
    })
    client.on('end', () => {
      if (!settled) {
        fail(new Error('SSH connection closed before ready'))
        return
      }
      notifyRemoteClose()
    })
    client.connect(buildConnectConfig(host, DEFAULT_READY_TIMEOUT_MS))
  })
}

function abortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) return signal.reason
  return new Error(typeof signal?.reason === 'string' ? signal.reason : 'aborted')
}
