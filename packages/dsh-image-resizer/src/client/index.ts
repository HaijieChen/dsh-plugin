import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import { DEFAULT_MAX_IMAGE_DIMENSION, installDefaultBrowserImageIntake } from './browser.ts'

export const name = 'dsh-image-resizer-client'

export function apply(ctx: ClientContext): void {
  ctx.effect(
    () => installDefaultBrowserImageIntake(DEFAULT_MAX_IMAGE_DIMENSION),
    'dsh-image-resizer: browser intake',
  )
}
