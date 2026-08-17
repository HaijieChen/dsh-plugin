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

export const SSHX_GUIDANCE = '本机已安装 dsh-ssh-interact 插件（两阶段交互 SSH）：侧边栏「堡垒机」可配置主机，也可在面板里点「连接」并输入短信验证码。Agent 工具 sshx_list / sshx_add / sshx_connect / sshx_exec / sshx_send / sshx_read / sshx_sessions / sshx_close。聊天弹窗若失败，请让用户在侧边栏堡垒机面板完成连接。配置存 ~/.dsh/dsh-ssh-interact.json。与 dsh-ssh 并存，不读它的主机表。不自动重连。用户提到「堡垒机 / 短信验证码 / 两阶段 SSH」时即指本插件。'

export function apply(ctx: Context, config: Config = {}): void {
  if (config.enabled === false) return

  const store = new ConfigStore()
  const hub = new SessionHub({ store, ask: createAskUser(ctx) })
  const gui = new GuiConnect(hub)
  ctx.effect(() => () => hub.dispose())
  ctx.effect(() => registerHostRoutes(ctx, store, gui), 'dsh-ssh-interact: routes')

  for (const tool of createTools(hub, store)) {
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
