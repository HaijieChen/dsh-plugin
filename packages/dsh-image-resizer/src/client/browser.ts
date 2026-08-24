import { createImageIntakeHandlers, type IntakeEventLike } from './intake.ts'
import {
  isResizableImage,
  resizeImageFile,
  type DecodedImage,
  type ImageCodec,
  type ResizableMediaType,
} from './resize.ts'

export const DEFAULT_MAX_IMAGE_DIMENSION = 2000

type IntakeKind = 'paste' | 'drop'

const LOSSY_MEDIA_TYPES: ReadonlySet<ResizableMediaType> = new Set([
  'image/jpeg',
  'image/webp',
])

export interface BrowserImageBitmap {
  width: number
  height: number
  close(): void
}

export interface BrowserCanvasContext {
  imageSmoothingEnabled: boolean
  imageSmoothingQuality: 'low' | 'medium' | 'high'
  drawImage(source: unknown, dx: number, dy: number, width: number, height: number): void
}

export interface BrowserCanvas {
  width: number
  height: number
  getContext(type: '2d'): BrowserCanvasContext | null
  toBlob(callback: (blob: Blob | null) => void, mediaType?: string, quality?: number): void
}

interface BrowserCodecEnvironment {
  decodeBitmap(file: File, target?: { width: number; height: number }): Promise<BrowserImageBitmap>
  createCanvas(): BrowserCanvas
}

interface BrowserEventTarget {
  addEventListener(type: string, listener: (event: unknown) => void, capture: boolean): void
  removeEventListener(type: string, listener: (event: unknown) => void, capture: boolean): void
}

interface BrowserDispatchTarget {
  dispatchEvent(event: unknown): boolean
}

export interface BrowserTransfer {
  readonly files: ArrayLike<File>
  getData(mediaType: string): string
}

export interface BrowserIntakeEnvironment {
  documentTarget: BrowserEventTarget & Partial<BrowserDispatchTarget>
  normalize(files: readonly File[]): Promise<readonly File[]>
  createTransfer(files: readonly File[], text: string): unknown
  createReplayEvent(kind: IntakeKind, transfer: unknown): object
  readTransfer(kind: IntakeKind, event: unknown): BrowserTransfer | null
}

function idempotentClose(bitmap: BrowserImageBitmap): () => void {
  let closed = false
  return () => {
    if (closed) return
    closed = true
    bitmap.close()
  }
}

export function createBrowserImageCodec(environment: BrowserCodecEnvironment): ImageCodec {
  return {
    async decode(file) {
      const bitmap = await environment.decodeBitmap(file)
      return {
        width: bitmap.width,
        height: bitmap.height,
        source: bitmap,
        close: idempotentClose(bitmap),
      }
    },
    async encode(file, decoded, target, mediaType) {
      decoded.close()
      const bitmap = await environment.decodeBitmap(file, target)
      const closeBitmap = idempotentClose(bitmap)
      const canvas = environment.createCanvas()
      canvas.width = target.width
      canvas.height = target.height
      try {
        const context = canvas.getContext('2d')
        if (context === null) throw new Error('2D canvas is unavailable')
        context.imageSmoothingEnabled = true
        context.imageSmoothingQuality = 'high'
        context.drawImage(bitmap, 0, 0, target.width, target.height)
        closeBitmap()

        const quality = LOSSY_MEDIA_TYPES.has(mediaType) ? 0.92 : undefined
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(value => {
            if (value === null) reject(new Error(`canvas failed to encode ${mediaType}`))
            else resolve(value)
          }, mediaType, quality)
        })
        if (blob.type !== mediaType) {
          throw new Error(`canvas encoded ${blob.type || 'an unknown media type'} instead of ${mediaType}`)
        }
        return blob
      } finally {
        closeBitmap()
        canvas.width = 0
        canvas.height = 0
      }
    },
  }
}

function canDispatch(value: object | null): value is object & BrowserDispatchTarget {
  return value !== null && 'dispatchEvent' in value
    && typeof (value as { dispatchEvent?: unknown }).dispatchEvent === 'function'
}

function isComposerTarget(target: object | null): boolean {
  if (target === null || !('closest' in target)) return false
  const closest = (target as { closest?: unknown }).closest
  return typeof closest === 'function'
    && closest.call(target, '[data-composer-card="true"]') !== null
}

function adaptEvent(
  environment: BrowserIntakeEnvironment,
  kind: IntakeKind,
  event: unknown,
): IntakeEventLike | null {
  if (typeof event !== 'object' || event === null) return null
  const candidate = event as {
    target?: object | null
    preventDefault?: () => void
    stopImmediatePropagation?: () => void
  }
  const target = candidate.target ?? null
  if (kind === 'paste' && !isComposerTarget(target)) return null
  if (typeof candidate.preventDefault !== 'function'
    || typeof candidate.stopImmediatePropagation !== 'function') return null

  const transfer = environment.readTransfer(kind, event)
  if (transfer === null) return null
  const files = Array.from(transfer.files)
  if (!files.some(isResizableImage)) return null
  return {
    target,
    files,
    text: kind === 'paste' ? transfer.getData('text/plain') : '',
    preventDefault: () => candidate.preventDefault?.(),
    stopImmediatePropagation: () => candidate.stopImmediatePropagation?.(),
  }
}

export function installBrowserImageIntake(environment: BrowserIntakeEnvironment): () => void {
  const replayed = new WeakSet<object>()
  let active = true
  let queue: Promise<void> = Promise.resolve()
  const normalize = (files: readonly File[]): Promise<readonly File[]> => {
    const result = queue.then(() => environment.normalize(files))
    queue = result.then(() => undefined, () => undefined)
    return result
  }
  const handlers = createImageIntakeHandlers({
    normalize,
    replay: (kind, originalTarget, files, text) => {
      if (!active) return
      const transfer = environment.createTransfer(files, text)
      const replay = environment.createReplayEvent(kind, transfer)
      replayed.add(replay)
      const target = canDispatch(originalTarget) ? originalTarget : environment.documentTarget
      if (!canDispatch(target)) throw new Error('image intake replay target is unavailable')
      target.dispatchEvent(replay)
    },
    onError: error => {
      if (active) console.warn('[dsh-image-resizer] image normalization failed; replaying originals', error)
    },
  })

  const listen = (kind: IntakeKind) => (event: unknown): void => {
    if (typeof event === 'object' && event !== null && replayed.delete(event)) return
    const adapted = adaptEvent(environment, kind, event)
    if (adapted !== null) handlers[kind](adapted)
  }
  const onPaste = listen('paste')
  const onDrop = listen('drop')
  environment.documentTarget.addEventListener('paste', onPaste, true)
  environment.documentTarget.addEventListener('drop', onDrop, true)
  return () => {
    active = false
    environment.documentTarget.removeEventListener('paste', onPaste, true)
    environment.documentTarget.removeEventListener('drop', onDrop, true)
  }
}

function readNativeTransfer(kind: IntakeKind, event: unknown): DataTransfer | null {
  if (typeof event !== 'object' || event === null) return null
  const candidate = event as { clipboardData?: DataTransfer | null; dataTransfer?: DataTransfer | null }
  return kind === 'paste' ? candidate.clipboardData ?? null : candidate.dataTransfer ?? null
}

function defaultBrowserEnvironment(maxDimension: number): BrowserIntakeEnvironment {
  const codec = createBrowserImageCodec({
    decodeBitmap: (file, target) => target === undefined
      ? createImageBitmap(file)
      : createImageBitmap(file, {
          resizeWidth: target.width,
          resizeHeight: target.height,
          resizeQuality: 'high',
        }),
    createCanvas: () => document.createElement('canvas'),
  })
  return {
    documentTarget: document,
    async normalize(files) {
      const normalized: File[] = []
      for (const file of files) normalized.push(await resizeImageFile(file, maxDimension, codec))
      return normalized
    },
    createTransfer(files, text) {
      const transfer = new DataTransfer()
      if (text !== '') transfer.items.add(text, 'text/plain')
      for (const file of files) transfer.items.add(file)
      return transfer
    },
    createReplayEvent: (kind, transfer) => kind === 'paste'
      ? new ClipboardEvent('paste', {
          clipboardData: transfer as DataTransfer,
          bubbles: true,
          cancelable: true,
          composed: true,
        })
      : new DragEvent('drop', {
          dataTransfer: transfer as DataTransfer,
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
    readTransfer: readNativeTransfer,
  }
}

export function installDefaultBrowserImageIntake(maxDimension = DEFAULT_MAX_IMAGE_DIMENSION): () => void {
  return installBrowserImageIntake(defaultBrowserEnvironment(maxDimension))
}
