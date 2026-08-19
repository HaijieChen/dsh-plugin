import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { AuthBanner } from './AuthBanner.tsx'
import { UsagePanel } from './UsagePanel.tsx'

export const name = 'dsh-grok-usage-client'

export const inject = ['slots']

export function apply(ctx: ClientContext): void {
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'subscription-usage',
    order: 18,
    label: '订阅额度',
    inject: () => ({}),
  }, UsagePanel))
  ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
    name: 'conversation.composer.dock',
    id: 'dsh-usage-auth',
    order: 5,
    label: '登录提示',
    inject: () => ({}),
  }, AuthBanner))
}
