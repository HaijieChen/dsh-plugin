import path from 'node:path'
import type { ModelResult } from './types.ts'

export const PLUGIN_PATH = '/plugins/dsh-release-board'
export const DEFAULT_RELATIVE = '.dsh/release-board.json'

export function resolveStorePath(input: { storePath?: string; workspaceCwd?: string }): ModelResult<string> {
  const storePath = input.storePath?.trim()
  if (storePath) {
    if (path.isAbsolute(storePath)) {
      return { ok: true, value: storePath }
    }
    return { ok: false, error: 'storePath 必须是绝对路径' }
  }
  if (input.workspaceCwd) {
    return { ok: true, value: path.join(input.workspaceCwd, DEFAULT_RELATIVE) }
  }
  return { ok: false, error: '当前会话没有工作区，请先打开项目或配置 storePath' }
}
