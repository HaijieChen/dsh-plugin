import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  dispose: vi.fn(),
  installDefaultBrowserImageIntake: vi.fn(),
}))

vi.mock('../src/client/browser.ts', () => ({
  DEFAULT_MAX_IMAGE_DIMENSION: 2000,
  installDefaultBrowserImageIntake: mocks.installDefaultBrowserImageIntake,
}))

import { apply, name } from '../src/client/index.ts'

describe('client plugin', () => {
  beforeEach(() => {
    mocks.dispose.mockClear()
    mocks.installDefaultBrowserImageIntake.mockReset()
    mocks.installDefaultBrowserImageIntake.mockReturnValue(mocks.dispose)
  })

  it('owns browser listeners through the Cordis fiber lifecycle', () => {
    let effect: (() => () => void) | undefined
    const ctx = {
      effect(callback: () => () => void): void {
        effect = callback
      },
    }

    apply(ctx as never)
    const cleanup = effect?.()

    expect(name).toBe('dsh-image-resizer-client')
    expect(mocks.installDefaultBrowserImageIntake).toHaveBeenCalledWith(2000)
    expect(cleanup).toBe(mocks.dispose)
  })
})
