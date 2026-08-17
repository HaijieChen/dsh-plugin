import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-user-questions'
import z from 'schemastery'
import { createAskUser } from './ask.ts'
import { GuiConnect } from './gui-connect.ts'
import { registerHostRoutes } from './routes.ts'
import { SessionHub } from './session.ts'
import { ConfigStore } from './store.ts'
import { createTools } from './tools.ts'

export const name = 'ssh-interact'

export const inject = ['tools', 'systemPrompt', 'userQuestions', 'webServer']

export interface Config {
  enabled?: boolean
  announceToAgent?: boolean
}

export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true),
  announceToAgent: z.boolean().default(true),
})

export const SSHX_GUIDANCE = '本机已安装 dsh-ssh-interact 插件（两阶段交互 SSH）：侧边栏「堡垒机」只负责配置主机。连接请调用 sshx_connect，验证码和选机会出现在对话里的连接卡片上，不要用系统提问弹窗、也不要让用户去侧边栏连。之后同一条 PTY 上 sshx_exec / sshx_send / sshx_read。配置存 ~/.dsh/dsh-ssh-interact.json。与 dsh-ssh 并存，不读它的主机表。不自动重连。'

export function apply(ctx: Context, config: Config = {}): void {
  if (config.enabled === false) return

  const store = new ConfigStore()
  const hub = new SessionHub({ store, ask: createAskUser(ctx) })
  const gui = new GuiConnect(hub)
  ctx.effect(() => () => hub.dispose())
  ctx.effect(() => registerHostRoutes(ctx, store, gui), 'dsh-ssh-interact: routes')

  for (const tool of createTools(hub, store, gui)) {
    ctx.tools.register(tool)
  }

  if (config.announceToAgent !== false) {
    ctx.systemPrompt.section({
      name: 'plugin:dsh-ssh-interact',
      order: 151,
      text: SSHX_GUIDANCE,
    })
  }
}
