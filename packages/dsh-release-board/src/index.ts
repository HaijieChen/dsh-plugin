import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import z from 'schemastery'
import { registerReleaseRoutes } from './routes.ts'
import { ReleaseStore } from './store.ts'
import { createTools } from './tools.ts'

export const name = 'release-board'

export const inject = ['webServer', 'tools', 'systemPrompt']

export interface Config {
  enabled?: boolean
  storePath?: string
  announceToAgent?: boolean
}

export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true),
  storePath: z.string(),
  announceToAgent: z.boolean().default(true),
})

export const RELEASE_GUIDANCE = '本机已安装 dsh-release-board 插件（环境发布单）：侧边栏「发布单」入口。按环境维护待办池，事项分 SQL / 环境变量 / 其他。当前会话工具 release_envs / release_items / release_add / release_update / release_done / release_reopen。本插件不执行 SQL、不改远程环境变量；先列出待办，用 bash 或 SSH 执行，失败把原因写入 note 且不要归档，成功再 release_done。人也可在侧边栏勾选。数据默认 <工作区>/.dsh/release-board.json，可配 storePath 共用。用户提到「发布单 / 环境发布 / 发布 SQL / 环境变量变更」时即指本插件。'

export function apply(ctx: Context, config: Config = {}): void {
  if (config.enabled === false) return

  const store = new ReleaseStore({
    readFile: filePath => readFile(filePath, 'utf8'),
    writeFile: (filePath, data, mode) => writeFile(filePath, data, { mode }),
    async mkdir(dir) {
      await mkdir(dir, { recursive: true })
    },
    rename,
    chmod,
  })

  const deps = {
    store,
    configuredStorePath: config.storePath,
    now: () => new Date().toISOString(),
    id: () => randomUUID(),
  }

  ctx.effect(() => registerReleaseRoutes(ctx, deps), 'dsh-release-board: routes')
  ctx.effect(() => {
    const dispose = createTools({
      ...deps,
      cwdOf: exec => exec.agent?.session.header.cwd,
    }).map(tool => ctx.tools.register(tool))
    return () => {
      for (const stop of dispose) stop()
    }
  }, 'dsh-release-board: tools')

  if (config.announceToAgent !== false) {
    ctx.systemPrompt.section({
      name: 'plugin:dsh-release-board',
      order: 160,
      text: RELEASE_GUIDANCE,
    })
  }
}
