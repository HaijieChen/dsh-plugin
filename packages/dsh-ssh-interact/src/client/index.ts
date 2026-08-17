import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import { mountChatOtp } from './ChatOtp.tsx'
import { ConnectCard } from './ConnectCard.tsx'
import { PanelController } from './controller.ts'
import { mountPanel } from './mount.ts'
import { mountSidebarEntry } from './sidebar-entry.ts'

export const name = 'dsh-ssh-interact-client'

export const inject = ['slots']

export function apply(ctx: ClientContext): void {
  const controller = new PanelController()
  const disposers: Array<() => void> = []
  try {
    disposers.push(mountSidebarEntry(controller))
    disposers.push(mountPanel(controller))
    disposers.push(mountChatOtp())
  } catch (error) {
    console.warn('[dsh-ssh-interact] mount failed:', error)
  }
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register(
    { name: 'tool.call.toolview', key: 'sshx_connect' },
    ConnectCard,
  ))
  ctx.effect(() => () => {
    for (const dispose of disposers.splice(0)) dispose()
  }, 'dsh-ssh-interact: ui')
}
