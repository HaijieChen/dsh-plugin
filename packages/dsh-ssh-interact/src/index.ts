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

export const SSHX_GUIDANCE = '本机已安装 dsh-ssh-interact 插件（两阶段交互 SSH）：侧边栏「堡垒机」只负责网关和资产配置，用户只在对话卡片里输入短信 MFA。资源机必须由 Agent 决定，不要让用户选择资源机；侧边栏 defaultTarget 仅供参考，不会代替 Agent 传入 target。涉及部署或环境排障时，先查询项目的云效流水线或部署主机组，确定主机名/IP 后把 target 传给 sshx_connect；target 缺失、未找到或有歧义时工具会保留 awaiting-host 并把菜单返回给 Agent，禁止任选第一台机器。之后在同一条 PTY 上使用 sshx_exec / sshx_send / sshx_read。配置全局共享，但 MFA、PTY 和会话操作只属于当前对话；ready 会话空闲 30 分钟回收，不自动重连。'

export function apply(ctx: Context, config: Config = {}): void {
  if (config.enabled === false) return

  const store = new ConfigStore()
  const hub = new SessionHub({ store, ask: createAskUser(ctx) })
  const gui = new GuiConnect(hub)
  ctx.effect(() => () => {
    gui.dispose()
    hub.dispose()
  })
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
