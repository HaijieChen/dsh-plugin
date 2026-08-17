import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { CodexUsageBadge } from './Badge.tsx'

export const name = 'dsh-codex-usage-client'

export const inject = ['slots']

export function apply(ctx: ClientContext): void {
  ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
    name: 'conversation.input.right',
    id: 'dsh-codex-usage',
    order: 20,
    label: 'Codex 额度',
    inject: () => ({}),
  }, CodexUsageBadge))
}
