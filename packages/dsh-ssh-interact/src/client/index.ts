import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import { PanelController } from './controller.ts'
import { mountPanel } from './mount.ts'
import { mountSidebarEntry } from './sidebar-entry.ts'

export const name = 'dsh-ssh-interact-client'

export function apply(ctx: ClientContext): void {
  const controller = new PanelController()
  const disposers: Array<() => void> = []
  try {
    disposers.push(mountSidebarEntry(controller))
    disposers.push(mountPanel(controller))
  } catch (error) {
    console.warn('[dsh-ssh-interact] mount failed:', error)
  }
  ctx.effect(() => () => {
    for (const dispose of disposers.splice(0)) dispose()
  }, 'dsh-ssh-interact: ui')
}
