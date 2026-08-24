import { describe, expect, it, vi } from 'vitest'
import { createImageIntakeHandlers, type IntakeEventLike } from '../src/client/intake.ts'
import { imageFile } from './helpers.ts'

function fakeEvent(files: readonly File[], target: object = {}, text = ''): IntakeEventLike & {
  preventDefault: ReturnType<typeof vi.fn>
  stopImmediatePropagation: ReturnType<typeof vi.fn>
} {
  return {
    target,
    files,
    text,
    preventDefault: vi.fn(),
    stopImmediatePropagation: vi.fn(),
  }
}

describe('createImageIntakeHandlers', () => {
  it('intercepts supported intake and replays normalized files', async () => {
    const original = imageFile()
    const normalized = imageFile('image/png', 'screen-resized.png')
    const event = fakeEvent([original])
    const replay = vi.fn()
    const handlers = createImageIntakeHandlers({
      normalize: async () => [normalized],
      replay,
    })

    handlers.paste(event)
    await vi.waitFor(() => expect(replay).toHaveBeenCalledOnce())

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopImmediatePropagation).toHaveBeenCalledOnce()
    expect(replay).toHaveBeenCalledWith('paste', event.target, [normalized], '')
  })

  it('replays paste text synchronously before normalized files', async () => {
    let resolveNormalization: ((files: readonly File[]) => void) | undefined
    const normalized = imageFile('image/png', 'screen-resized.png')
    const event = fakeEvent([imageFile()], {}, 'caption')
    const replay = vi.fn()
    const handlers = createImageIntakeHandlers({
      normalize: () => new Promise(resolve => { resolveNormalization = resolve }),
      replay,
    })

    handlers.paste(event)

    expect(replay).toHaveBeenCalledOnce()
    expect(replay).toHaveBeenNthCalledWith(1, 'paste', event.target, [], 'caption')

    resolveNormalization?.([normalized])
    await vi.waitFor(() => expect(replay).toHaveBeenCalledTimes(2))
    expect(replay).toHaveBeenNthCalledWith(2, 'paste', event.target, [normalized], '')
  })

  it('does not intercept GIF-only intake', async () => {
    const event = fakeEvent([imageFile('image/gif', 'animation.gif')])
    const replay = vi.fn()
    const handlers = createImageIntakeHandlers({
      normalize: async files => files,
      replay,
    })

    handlers.drop(event)

    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(replay).not.toHaveBeenCalled()
  })

  it('replays original files when normalization fails', async () => {
    const original = imageFile()
    const event = fakeEvent([original])
    const replay = vi.fn()
    const onError = vi.fn()
    const handlers = createImageIntakeHandlers({
      normalize: async () => { throw new Error('decode failed') },
      replay,
      onError,
    })

    handlers.drop(event)
    await vi.waitFor(() => expect(replay).toHaveBeenCalledOnce())

    expect(onError).toHaveBeenCalledOnce()
    expect(replay).toHaveBeenCalledWith('drop', event.target, [original], '')
  })
})
