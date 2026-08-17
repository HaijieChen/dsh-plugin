import { describe, expect, it } from 'vitest'
import { createAskUser } from '../src/ask.ts'

describe('createAskUser', () => {
  it('forwards the agent into userQuestions.ask', async () => {
    const seen: Array<{ agent?: { id: string } }> = []
    const ask = createAskUser({
      userQuestions: {
        async ask(request) {
          seen.push({ agent: request.agent })
          return { answers: [{ id: 'sms', selected: [], custom: '654321' }] }
        },
      },
    })
    const agent = { id: 'session-1' }
    await expect(ask.sms('OTP:', undefined, agent)).resolves.toBe('654321')
    expect(seen).toEqual([{ agent }])
  })

  it('rejects ask without a code', async () => {
    const ask = createAskUser({
      userQuestions: {
        async ask() {
          return { answers: [{ id: 'sms', selected: [] }] }
        },
      },
    })
    await expect(ask.sms('OTP:')).rejects.toThrow('用户未提供验证码')
  })
})
