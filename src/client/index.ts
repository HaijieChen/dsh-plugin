import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { GrokUsageBadge } from './Badge.tsx'

export const name = 'dsh-grok-usage-client'

export const inject = ['slots']

export function apply(ctx: ClientContext): void {
  ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
    name: 'conversation.input.right',
    id: 'dsh-grok-usage',
    order: 10,
    label: 'Grok 额度',
    inject: () => ({}),
  }, GrokUsageBadge))
}
