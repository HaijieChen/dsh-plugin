import { describe, expect, it, vi } from 'vitest'
import { PromptBridge } from '../src/prompt-bridge.ts'

describe('PromptBridge', () => {
  it('resolves sms when answer is posted', async () => {
    const bridge = new PromptBridge()
    const pending = bridge.sms('OTP:')
    expect(bridge.pending?.kind).toBe('sms')
    expect(bridge.answer('654321')).toBe(true)
    await expect(pending).resolves.toBe('654321')
    expect(bridge.pending).toBeUndefined()
  })

  it('returns false when nothing is waiting', () => {
    expect(new PromptBridge().answer('1')).toBe(false)
  })

  it('times out an unanswered SMS and clears the pending prompt', async () => {
    vi.useFakeTimers()
    try {
      const bridge = new PromptBridge(1_000)
      const pending = bridge.sms('OTP:')
      const rejected = expect(pending).rejects.toThrow('SMS input timed out')

      await vi.advanceTimersByTimeAsync(1_000)
      await rejected

      expect(bridge.pending).toBeUndefined()
      expect(bridge.answer('late')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('accepts a fresh prompt after the previous prompt times out', async () => {
    vi.useFakeTimers()
    try {
      const bridge = new PromptBridge(1_000)
      const first = bridge.sms('OTP:')
      const rejected = expect(first).rejects.toThrow('SMS input timed out')
      await vi.advanceTimersByTimeAsync(1_000)
      await rejected

      const second = bridge.sms('OTP again:')
      expect(bridge.answer('654321')).toBe(true)
      await expect(second).resolves.toBe('654321')
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects immediately when the abort signal is already aborted', async () => {
    const bridge = new PromptBridge(1_000)
    const abort = new AbortController()
    abort.abort()

    await expect(bridge.sms('OTP:', abort.signal)).rejects.toThrow('aborted')
    expect(bridge.pending).toBeUndefined()
  })
})
