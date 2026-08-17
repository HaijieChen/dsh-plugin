import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'

export interface LoginStartResult {
  started: boolean
  error?: string
}

export interface LoginWaitResult {
  ok: boolean
  output: string
}

export interface LoginSpawn {
  (command: string, args: string[]): ChildProcess
}

const LOGIN_TIMEOUT_MS = 10 * 60 * 1000

export class GrokLoginRunner {
  private child: ChildProcess | undefined
  private waiting: Promise<LoginWaitResult> | undefined
  private output = ''
  private cancelled = false

  constructor(private readonly deps: { spawn: LoginSpawn; timeoutMs?: number } = { spawn: defaultSpawn }) {}

  isRunning(): boolean {
    return this.child !== undefined
  }

  start(): LoginStartResult {
    if (this.child !== undefined) return { started: true }
    try {
      const child = this.deps.spawn('grok', ['login', '--oauth'])
      this.child = child
      this.output = ''
      this.cancelled = false
      const onData = (chunk: Buffer | string) => {
        this.output = `${this.output}${chunk}`.slice(-2000)
      }
      child.stdout?.on('data', onData)
      child.stderr?.on('data', onData)
      this.waiting = new Promise((resolve) => {
        const timer = setTimeout(() => {
          this.kill('SIGTERM')
          resolve({ ok: false, output: redact('登录超时') })
        }, this.deps.timeoutMs ?? LOGIN_TIMEOUT_MS)
        child.once('error', (error) => {
          clearTimeout(timer)
          this.child = undefined
          resolve({ ok: false, output: redact(error.message) })
        })
        child.once('exit', (code) => {
          clearTimeout(timer)
          this.child = undefined
          if (this.cancelled) {
            resolve({ ok: false, output: '已取消' })
            return
          }
          if (code === 0) resolve({ ok: true, output: redact(this.output) })
          else resolve({ ok: false, output: redact(this.output || `login exited ${code ?? 'null'}`) })
        })
      })
      return { started: true }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { started: false, error: '未找到 grok CLI，请先安装 Grok Build' }
      }
      return { started: false, error: error instanceof Error ? error.message : 'login failed' }
    }
  }

  wait(): Promise<LoginWaitResult> {
    return this.waiting ?? Promise.resolve({ ok: false, output: '没有进行中的登录' })
  }

  cancel(): void {
    if (this.child === undefined) return
    this.cancelled = true
    this.kill('SIGTERM')
  }

  private kill(signal: NodeJS.Signals): void {
    const child = this.child
    if (child === undefined) return
    child.kill(signal)
  }
}

function defaultSpawn(command: string, args: string[]): ChildProcess {
  return nodeSpawn(command, args, {
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function redact(text: string): string {
  return text
    .replace(/[A-Za-z0-9_-]{20,}/g, '[redacted]')
    .slice(0, 240)
}
