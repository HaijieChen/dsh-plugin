import { describe, expect, it, vi } from 'vitest'
import {
  createBrowserImageCodec,
  installBrowserImageIntake,
  type BrowserCanvas,
  type BrowserImageBitmap,
  type BrowserIntakeEnvironment,
  type BrowserTransfer,
} from '../src/client/browser.ts'
import { resizeImageFile } from '../src/client/resize.ts'
import { imageFile } from './helpers.ts'

function createIntakeHarness(
  normalize: BrowserIntakeEnvironment['normalize'],
): {
  environment: BrowserIntakeEnvironment
  listeners: Map<string, (event: unknown) => void>
  dispatched: unknown[]
  target: { closest(): object; dispatchEvent(event: unknown): boolean }
  removeEventListener: ReturnType<typeof vi.fn>
} {
  const listeners = new Map<string, (event: unknown) => void>()
  const removeEventListener = vi.fn()
  const dispatched: unknown[] = []
  const target = {
    closest: () => ({}),
    dispatchEvent(event: unknown) {
      dispatched.push(event)
      const type = (event as { type: string }).type
      listeners.get(type)?.(event)
      return true
    },
  }
  const documentTarget = {
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    removeEventListener,
  }
  const environment: BrowserIntakeEnvironment = {
    documentTarget,
    normalize,
    createTransfer: (files, text): BrowserTransfer => ({
      files,
      getData: () => text,
    }),
    createReplayEvent: (kind, transfer) => ({
      type: kind,
      target,
      ...(kind === 'paste' ? { clipboardData: transfer } : { dataTransfer: transfer }),
      preventDefault: vi.fn(),
      stopImmediatePropagation: vi.fn(),
    }),
    readTransfer: (kind, event) => {
      const candidate = event as { clipboardData?: BrowserTransfer; dataTransfer?: BrowserTransfer }
      return kind === 'paste' ? candidate.clipboardData ?? null : candidate.dataTransfer ?? null
    },
  }
  return { environment, listeners, dispatched, target, removeEventListener }
}

function originalEvent(
  kind: 'paste' | 'drop',
  target: object,
  files: readonly File[] = [imageFile()],
  text = 'caption',
): {
  target: object
  clipboardData?: BrowserTransfer
  dataTransfer?: BrowserTransfer
  preventDefault: ReturnType<typeof vi.fn>
  stopImmediatePropagation: ReturnType<typeof vi.fn>
} {
  const transfer: BrowserTransfer = { files, getData: () => text }
  return {
    target,
    ...(kind === 'paste' ? { clipboardData: transfer } : { dataTransfer: transfer }),
    preventDefault: vi.fn(),
    stopImmediatePropagation: vi.fn(),
  }
}

describe('createBrowserImageCodec', () => {
  it('downsamples before encoding and releases bitmap and canvas memory promptly', async () => {
    const events: string[] = []
    const probe: BrowserImageBitmap = {
      width: 2560,
      height: 1440,
      close: () => events.push('probe-close'),
    }
    const resized: BrowserImageBitmap = {
      width: 2000,
      height: 1125,
      close: () => events.push('resized-close'),
    }
    const decodeBitmap = vi.fn(async (_file: File, target?: { width: number; height: number }) => {
      events.push(target === undefined ? 'probe-decode' : `resized-decode:${target.width}x${target.height}`)
      return target === undefined ? probe : resized
    })
    const drawImage = vi.fn(() => events.push('draw'))
    const canvas: BrowserCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage, imageSmoothingEnabled: false, imageSmoothingQuality: 'low' }),
      toBlob: (callback, mediaType) => {
        events.push('toBlob')
        callback(new Blob(['resized'], { type: mediaType }))
      },
    }
    const codec = createBrowserImageCodec({ decodeBitmap, createCanvas: () => canvas })

    const result = await resizeImageFile(imageFile(), 2000, codec)

    expect(events).toEqual([
      'probe-decode',
      'probe-close',
      'resized-decode:2000x1125',
      'draw',
      'resized-close',
      'toBlob',
    ])
    expect(drawImage).toHaveBeenCalledWith(resized, 0, 0, 2000, 1125)
    expect(result.type).toBe('image/png')
    expect(canvas.width).toBe(0)
    expect(canvas.height).toBe(0)
  })

  it('releases resources when canvas returns the wrong media type', async () => {
    const probeClose = vi.fn()
    const resizedClose = vi.fn()
    const canvas: BrowserCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: vi.fn(), imageSmoothingEnabled: false, imageSmoothingQuality: 'low' }),
      toBlob: callback => callback(new Blob(['wrong'], { type: 'image/png' })),
    }
    const codec = createBrowserImageCodec({
      decodeBitmap: vi.fn()
        .mockResolvedValueOnce({ width: 2560, height: 1440, close: probeClose })
        .mockResolvedValueOnce({ width: 2000, height: 1125, close: resizedClose }),
      createCanvas: () => canvas,
    })

    await expect(resizeImageFile(imageFile('image/webp'), 2000, codec)).rejects.toThrow('image/webp')
    expect(probeClose).toHaveBeenCalledOnce()
    expect(resizedClose).toHaveBeenCalledOnce()
    expect(canvas.width).toBe(0)
    expect(canvas.height).toBe(0)
  })
})

describe('installBrowserImageIntake', () => {
  it('captures composer paste, preserves text, and avoids synthetic-event recursion', async () => {
    const normalized = imageFile('image/png', 'screen-resized.png')
    const normalize = vi.fn(async () => [normalized])
    const harness = createIntakeHarness(normalize)
    const dispose = installBrowserImageIntake(harness.environment)
    const original = originalEvent('paste', harness.target)

    harness.listeners.get('paste')?.(original)
    await vi.waitFor(() => expect(harness.dispatched).toHaveLength(2))

    expect(original.preventDefault).toHaveBeenCalledOnce()
    expect(original.stopImmediatePropagation).toHaveBeenCalledOnce()
    expect(normalize).toHaveBeenCalledOnce()
    const textTransfer = (harness.dispatched[0] as { clipboardData: BrowserTransfer }).clipboardData
    expect(Array.from(textTransfer.files)).toEqual([])
    expect(textTransfer.getData('text/plain')).toBe('caption')
    const imageTransfer = (harness.dispatched[1] as { clipboardData: BrowserTransfer }).clipboardData
    expect(Array.from(imageTransfer.files)).toEqual([normalized])
    expect(imageTransfer.getData('text/plain')).toBe('')

    dispose()
    expect(harness.removeEventListener).toHaveBeenCalledWith('paste', expect.any(Function), true)
    expect(harness.removeEventListener).toHaveBeenCalledWith('drop', expect.any(Function), true)
  })

  it('captures document drops and replays normalized files', async () => {
    const normalized = imageFile('image/png', 'drop-resized.png')
    const harness = createIntakeHarness(async () => [normalized])
    installBrowserImageIntake(harness.environment)
    const original = originalEvent('drop', harness.target)

    harness.listeners.get('drop')?.(original)
    await vi.waitFor(() => expect(harness.dispatched).toHaveLength(1))

    const transfer = (harness.dispatched[0] as { dataTransfer: BrowserTransfer }).dataTransfer
    expect(Array.from(transfer.files)).toEqual([normalized])
    expect(transfer.getData('text/plain')).toBe('')
  })

  it('ignores paste outside a conversation composer before reading clipboard data', () => {
    const harness = createIntakeHarness(vi.fn(async files => files))
    const readTransfer = vi.spyOn(harness.environment, 'readTransfer')
    installBrowserImageIntake(harness.environment)
    const original = originalEvent('paste', { closest: () => null })

    harness.listeners.get('paste')?.(original)

    expect(original.preventDefault).not.toHaveBeenCalled()
    expect(readTransfer).not.toHaveBeenCalled()
  })

  it('does not replay an in-flight normalization after disposal', async () => {
    let resolveNormalization: ((files: readonly File[]) => void) | undefined
    const normalize = vi.fn(() => new Promise<readonly File[]>(resolve => { resolveNormalization = resolve }))
    const harness = createIntakeHarness(normalize)
    const dispose = installBrowserImageIntake(harness.environment)

    harness.listeners.get('paste')?.(originalEvent('paste', harness.target, [imageFile()], ''))
    await vi.waitFor(() => expect(normalize).toHaveBeenCalledOnce())
    dispose()
    resolveNormalization?.([imageFile('image/png', 'resized.png')])
    await Promise.resolve()
    await Promise.resolve()

    expect(harness.dispatched).toHaveLength(0)
  })

  it('serializes rapid intake events to cap bitmap work at one', async () => {
    let resolveFirst: ((files: readonly File[]) => void) | undefined
    const normalize = vi.fn()
      .mockImplementationOnce(() => new Promise<readonly File[]>(resolve => { resolveFirst = resolve }))
      .mockResolvedValue([imageFile('image/png', 'second-resized.png')])
    const harness = createIntakeHarness(normalize)
    installBrowserImageIntake(harness.environment)

    harness.listeners.get('paste')?.(originalEvent('paste', harness.target))
    harness.listeners.get('paste')?.(originalEvent('paste', harness.target))
    await vi.waitFor(() => expect(normalize).toHaveBeenCalledOnce())

    resolveFirst?.([imageFile('image/png', 'first-resized.png')])
    await vi.waitFor(() => expect(normalize).toHaveBeenCalledTimes(2))
  })
})
