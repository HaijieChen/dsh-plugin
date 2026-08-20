import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'

describe('client OTP wiring', () => {
  test('registers the MFA prompt in the conversation input dock', () => {
    const source = readFileSync(fileURLToPath(new URL('../src/client/index.ts', import.meta.url)), 'utf8')

    expect(source).toContain("ctx.slots.inject('conversation.input.dock'")
    expect(source).toContain("name: 'conversation.input.dock'")
  })

  test('does not render a user-facing resource selector', () => {
    const source = readFileSync(fileURLToPath(new URL('../src/client/OtpForm.tsx', import.meta.url)), 'utf8')

    expect(source).not.toContain("kind === 'host'")
    expect(source).not.toContain('选择资源机')
  })
})
