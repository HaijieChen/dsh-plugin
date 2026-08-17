import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { GrokLoginRunner } from '../src/login.ts'

class FakeChild extends EventEmitter {
  killed = false
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  kill = () => {
    this.killed = true
    this.emit('exit', 1, 'SIGTERM')
    return true
  }
}

describe('GrokLoginRunner', () => {
  it('starts grok login --oauth once and reports running', async () => {
    const spawned: Array<{ command: string; args: string[] }> = []
    const child = new FakeChild()
    const runner = new GrokLoginRunner({
      spawn: (command, args) => {
        spawned.push({ command, args })
        return child as never
      },
    })

    const first = runner.start()
    const second = runner.start()
    expect(first).toEqual({ started: true })
    expect(second).toEqual({ started: true })
    expect(runner.isRunning()).toBe(true)
    expect(spawned).toEqual([{ command: 'grok', args: ['login', '--oauth'] }])

    const done = runner.wait()
    child.emit('exit', 0, null)
    await expect(done).resolves.toEqual({ ok: true, output: '' })
    expect(runner.isRunning()).toBe(false)
  })

  it('returns a missing-cli error when spawn throws ENOENT', () => {
    const runner = new GrokLoginRunner({
      spawn: () => {
        const error = new Error('not found') as NodeJS.ErrnoException
        error.code = 'ENOENT'
        throw error
      },
    })
    expect(runner.start()).toEqual({ started: false, error: '未找到 grok CLI，请先安装 Grok Build' })
  })

  it('cancels a running process', async () => {
    const child = new FakeChild()
    const runner = new GrokLoginRunner({
      spawn: () => child as never,
    })
    runner.start()
    const done = runner.wait()
    runner.cancel()
    await expect(done).resolves.toEqual({ ok: false, output: '已取消' })
    expect(child.killed).toBe(true)
  })
})
