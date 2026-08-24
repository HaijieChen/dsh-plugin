import { describe, expect, it, vi } from 'vitest'
import { fitWithin, resizeImageFile, type ImageCodec } from '../src/client/resize.ts'
import { imageFile } from './helpers.ts'

function codecFor(width: number, height: number): ImageCodec & {
  decode: ReturnType<typeof vi.fn>
  encode: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
} {
  const close = vi.fn()
  return {
    close,
    decode: vi.fn(async () => ({ width, height, source: { width, height }, close })),
    encode: vi.fn(async (_file, _decoded, target, mediaType) => new Blob([
      `${target.width}x${target.height}`,
    ], { type: mediaType })),
  }
}

describe('fitWithin', () => {
  it('preserves aspect ratio while capping the longest side', () => {
    expect(fitWithin(2560, 1440, 2000)).toEqual({ width: 2000, height: 1125 })
    expect(fitWithin(1440, 2560, 2000)).toEqual({ width: 1125, height: 2000 })
  })
})

describe('resizeImageFile', () => {
  it('resizes an oversized screenshot and preserves file metadata', async () => {
    const file = imageFile()
    const codec = codecFor(2560, 1440)

    const result = await resizeImageFile(file, 2000, codec)

    expect(result).not.toBe(file)
    expect(result.name).toBe('screen.png')
    expect(result.type).toBe('image/png')
    expect(result.lastModified).toBe(123)
    expect(codec.encode).toHaveBeenCalledWith(
      file,
      expect.objectContaining({ width: 2560, height: 1440, source: { width: 2560, height: 1440 } }),
      { width: 2000, height: 1125 },
      'image/png',
    )
    expect(codec.close).toHaveBeenCalledOnce()
  })

  it('returns an in-limit image unchanged without re-encoding', async () => {
    const file = imageFile()
    const codec = codecFor(1440, 900)

    await expect(resizeImageFile(file, 2000, codec)).resolves.toBe(file)
    expect(codec.encode).not.toHaveBeenCalled()
    expect(codec.close).toHaveBeenCalledOnce()
  })

  it('leaves GIF and unsupported image types untouched without decoding', async () => {
    const gif = imageFile('image/gif', 'animation.gif')
    const bitmap = imageFile('image/bmp', 'legacy.bmp')
    const codec = codecFor(4000, 3000)

    await expect(resizeImageFile(gif, 2000, codec)).resolves.toBe(gif)
    await expect(resizeImageFile(bitmap, 2000, codec)).resolves.toBe(bitmap)
    expect(codec.decode).not.toHaveBeenCalled()
  })

  it('propagates conversion failures so the intake layer can replay originals', async () => {
    const codec = codecFor(2560, 1440)
    codec.encode.mockRejectedValueOnce(new Error('canvas failed'))

    await expect(resizeImageFile(imageFile(), 2000, codec)).rejects.toThrow('canvas failed')
    expect(codec.close).toHaveBeenCalledOnce()
  })
})
