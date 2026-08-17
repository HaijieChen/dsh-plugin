import path from 'node:path'
import { EMPTY_FILE, parseReleaseFile } from './model.ts'
import type { ModelResult, ReleaseFile } from './types.ts'

const LOAD_ERROR = '发布单文件损坏或版本不支持，请先备份再处理'
export const LOAD_IO_ERROR = '读取发布单失败'
export const SAVE_ERROR = '写入发布单失败'
const FILE_MODE = 0o600

export interface StoreIo {
  readFile(path: string): Promise<string>
  writeFile(path: string, data: string, mode: number): Promise<void>
  mkdir(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  chmod(path: string, mode: number): Promise<void>
}

function isEnoent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

export class ReleaseStore {
  constructor(private readonly io: StoreIo) {}

  async load(filePath: string): Promise<ModelResult<ReleaseFile>> {
    let text: string
    try {
      text = await this.io.readFile(filePath)
    } catch (error) {
      if (isEnoent(error)) return { ok: true, value: EMPTY_FILE }
      return { ok: false, error: LOAD_IO_ERROR }
    }
    if (text.trim() === '') return { ok: true, value: EMPTY_FILE }
    try {
      return parseReleaseFile(JSON.parse(text))
    } catch {
      return { ok: false, error: LOAD_ERROR }
    }
  }

  async save(filePath: string, file: ReleaseFile): Promise<ModelResult<void>> {
    try {
      await this.io.mkdir(path.dirname(filePath))
      const tmp = `${filePath}.${process.pid}.tmp`
      await this.io.writeFile(tmp, `${JSON.stringify(file, null, 2)}\n`, FILE_MODE)
      await this.io.chmod(tmp, FILE_MODE)
      await this.io.rename(tmp, filePath)
      return { ok: true, value: undefined }
    } catch {
      return { ok: false, error: SAVE_ERROR }
    }
  }
}
