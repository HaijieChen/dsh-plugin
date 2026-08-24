export type ResizableMediaType = 'image/png' | 'image/jpeg' | 'image/webp'
export type ResizableImageFile = File & { readonly type: ResizableMediaType }

const RESIZABLE_MEDIA_TYPES: ReadonlySet<string> = new Set<ResizableMediaType>([
  'image/png',
  'image/jpeg',
  'image/webp',
])

export interface DecodedImage {
  width: number
  height: number
  source: unknown
  close(): void
}

export interface ImageCodec {
  decode(file: ResizableImageFile): Promise<DecodedImage>
  encode(
    file: ResizableImageFile,
    decoded: DecodedImage,
    target: { width: number; height: number },
    mediaType: ResizableMediaType,
  ): Promise<Blob>
}

export function isResizableImage(file: File): file is ResizableImageFile {
  return RESIZABLE_MEDIA_TYPES.has(file.type)
}

export function fitWithin(width: number, height: number, maxDimension: number): { width: number; height: number } {
  if (!Number.isFinite(width) || width <= 0
    || !Number.isFinite(height) || height <= 0
    || !Number.isFinite(maxDimension) || maxDimension <= 0) {
    throw new RangeError('image dimensions and limit must be positive finite numbers')
  }
  const longest = Math.max(width, height)
  if (longest <= maxDimension) return { width, height }
  const scale = maxDimension / longest
  if (width >= height) {
    return { width: Math.floor(maxDimension), height: Math.max(1, Math.round(height * scale)) }
  }
  return { width: Math.max(1, Math.round(width * scale)), height: Math.floor(maxDimension) }
}

export async function resizeImageFile(file: File, maxDimension: number, codec: ImageCodec): Promise<File> {
  if (!isResizableImage(file)) return file
  const decoded = await codec.decode(file)
  try {
    if (Math.max(decoded.width, decoded.height) <= maxDimension) return file
    const target = fitWithin(decoded.width, decoded.height, maxDimension)
    const blob = await codec.encode(file, decoded, target, file.type)
    return new File([blob], file.name, {
      type: file.type,
      lastModified: file.lastModified,
    })
  } finally {
    decoded.close()
  }
}
