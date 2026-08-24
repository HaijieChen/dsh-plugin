import { isResizableImage } from './resize.ts'

export interface IntakeEventLike {
  target: object | null
  files: readonly File[]
  text: string
  preventDefault(): void
  stopImmediatePropagation(): void
}

export interface ImageIntakeHandlers {
  paste(event: IntakeEventLike): void
  drop(event: IntakeEventLike): void
}

interface ImageIntakeOptions {
  normalize(files: readonly File[]): Promise<readonly File[]>
  replay(kind: 'paste' | 'drop', target: object | null, files: readonly File[], text: string): void
  onError?(error: unknown): void
}

export function createImageIntakeHandlers(options: ImageIntakeOptions): ImageIntakeHandlers {
  const handle = (kind: 'paste' | 'drop', event: IntakeEventLike): void => {
    const originals = event.files
    if (!originals.some(isResizableImage)) return

    event.preventDefault()
    event.stopImmediatePropagation()
    const replay = (files: readonly File[], text: string): void => {
      try {
        options.replay(kind, event.target, files, text)
      } catch (error) {
        options.onError?.(error)
      }
    }
    if (kind === 'paste' && event.text !== '') replay([], event.text)
    void options.normalize(originals).then(
      files => replay(files, ''),
      error => {
        options.onError?.(error)
        replay(originals, '')
      },
    )
  }

  return {
    paste: event => handle('paste', event),
    drop: event => handle('drop', event),
  }
}
