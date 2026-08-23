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
import { ConfigStore, DEFAULT_INVENTORY_TTL_MS, MAX_INVENTORY_TTL_MS } from './store.ts'
import { createTools } from './tools.ts'

export const name = 'ssh-interact'

export const inject = ['tools', 'systemPrompt', 'userQuestions', 'webServer']

export interface Config {
  enabled?: boolean
  announceToAgent?: boolean
  inventoryTtlMs?: number
}

export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true),
  announceToAgent: z.boolean().default(true),
  inventoryTtlMs: z.number().min(1_000).max(MAX_INVENTORY_TTL_MS).default(DEFAULT_INVENTORY_TTL_MS),
})

export const SSHX_GUIDANCE = '本机已安装 dsh-ssh-interact 插件（两阶段交互 SSH）。侧边栏「堡垒机」只负责网关和人工资产配置；Agent 必须自行决定资源机，不要让用户选择资源机，也禁止任选第一个候选。统一流程：sshx_list 只列堡垒机与库存汇总，不能用于选择资源；先调用 ownerless/cache-only 的 sshx_search_assets(alias, query)；refresh-required 时显式以 refresh=true 重试，reset-required 时再以 refresh=true reset=true 确认；只有 status=unique 且返回 resolvedTarget 时才调用 sshx_connect(alias, target)。ambiguous/no-match 应改进查询，不能猜测。刷新和连接中只有短信 MFA 可由用户处理；成功刷新会保留当前对话的 awaiting-host PTY，随后 sshx_connect 复用它而不重复短信。初始 query 可来自当前项目上下文或外部部署信息，但本插件不强制依赖某个流水线系统。defaultTarget 仅为侧栏提示。之后在同一条 PTY 上使用 sshx_exec / sshx_send / sshx_read。配置和库存全局共享；MFA、PTY、锁和会话只属于当前对话；ready 会话空闲 30 分钟回收且不自动重连。'

export function apply(ctx: Context, config: Config = {}): void {
  if (config.enabled === false) return

  const store = new ConfigStore()
  const inventoryTtlMs = config.inventoryTtlMs ?? DEFAULT_INVENTORY_TTL_MS
  const hub = new SessionHub({ store, ask: createAskUser(ctx), inventoryTtlMs })
  const gui = new GuiConnect(hub)
  ctx.effect(() => () => {
    gui.dispose()
    hub.dispose()
  })
  ctx.effect(() => registerHostRoutes(ctx, store, gui), 'dsh-ssh-interact: routes')

  for (const tool of createTools(hub, store, gui, { inventoryTtlMs })) {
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
