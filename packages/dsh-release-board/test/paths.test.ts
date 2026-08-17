import { describe, expect, it } from 'vitest'
import { resolveStorePath } from '../src/paths.ts'

describe('resolveStorePath', () => {
  it('uses configured absolute storePath', () => {
    expect(resolveStorePath({ storePath: '/tmp/shared.json', workspaceCwd: '/proj' }))
      .toEqual({ ok: true, value: '/tmp/shared.json' })
  })

  it('rejects relative storePath', () => {
    const result = resolveStorePath({ storePath: 'rel.json' })
    expect(result.ok).toBe(false)
  })

  it('joins workspace default', () => {
    expect(resolveStorePath({ workspaceCwd: '/proj' }))
      .toEqual({ ok: true, value: '/proj/.dsh/release-board.json' })
  })

  it('errors when neither is usable', () => {
    const result = resolveStorePath({})
    expect(result.ok).toBe(false)
  })
})
