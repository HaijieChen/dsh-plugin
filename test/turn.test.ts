import { describe, expect, it } from 'vitest'
import { didTurnIdle } from '../src/turn.ts'

describe('didTurnIdle', () => {
  it('is true only on the running → idle edge', () => {
    expect(didTurnIdle(true, false)).toBe(true)
    expect(didTurnIdle(false, false)).toBe(false)
    expect(didTurnIdle(true, true)).toBe(false)
    expect(didTurnIdle(false, true)).toBe(false)
  })
})
