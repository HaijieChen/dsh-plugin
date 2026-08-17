import { describe, expect, it } from 'vitest'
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
})
