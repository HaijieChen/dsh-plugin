import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Client as SshClient, ConnectConfig, Prompt } from 'ssh2'
import { classifyPrompt } from './prompt.ts'
import type { SessionIo } from './session.ts'
import { expandHome } from './store.ts'
import type { InteractHost } from './types.ts'

const { Client } = createRequire(import.meta.url)('ssh2') as {
  Client: typeof SshClient
}

function buildConnectConfig(host: InteractHost): ConnectConfig {
  const config: ConnectConfig = {
    host: host.host,
    port: host.port,
    username: host.user,
    privateKey: readFileSync(expandHome(host.keyPath)),
    readyTimeout: 15_000,
    keepaliveInterval: 15_000,
    tryKeyboard: true,
  }
  if (host.passphrase !== undefined) config.passphrase = host.passphrase
  return config
}

export function openPtySession(
  host: InteractHost,
  hooks?: {
    onKeyboardInteractive?: (prompts: string[]) => Promise<string[]>
  },
): Promise<SessionIo> {
  return new Promise((resolve, reject) => {
    const client = new Client()
    let settled = false

    const fail = (err: unknown) => {
      if (settled) return
      settled = true
      try {
        client.end()
      } catch {
        // ignore
      }
      reject(err instanceof Error ? err : new Error(String(err)))
    }

    client.on('keyboard-interactive', (_name, _instructions, _lang, prompts: Prompt[], finish) => {
      const texts = prompts.map((prompt) => prompt.prompt)
      if (!texts.some((text) => {
        const kind = classifyPrompt(text)
        return kind === 'sms' || kind === 'sms-retry'
      })) return
      const hook = hooks?.onKeyboardInteractive
      if (!hook) return
      hook(texts).then(finish, fail)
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
        stream.on('error', fail)
        if (settled) return
        settled = true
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
        })
      })
    })

    client.on('error', fail)
    client.connect(buildConnectConfig(host))
  })
}
