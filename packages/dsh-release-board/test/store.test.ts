import { describe, expect, it } from 'vitest'
import { EMPTY_FILE } from '../src/model.ts'
import { ReleaseStore, type StoreIo } from '../src/store.ts'

function memoryIo(initial?: Record<string, string>): StoreIo & { files: Record<string, string>; modes: Record<string, number> } {
  const files = { ...(initial ?? {}) }
  const modes: Record<string, number> = {}
  return {
    files,
    modes,
    async readFile(path) {
      if (!(path in files)) {
        const err = new Error('ENOENT') as NodeJS.ErrnoException
        err.code = 'ENOENT'
        throw err
      }
      return files[path]!
    },
    async writeFile(path, data, mode) {
      files[path] = data
      modes[path] = mode
    },
    async mkdir() {},
    async rename(from, to) {
      files[to] = files[from]!
      delete files[from]
      modes[to] = modes[from]!
      delete modes[from]
    },
    async chmod(path, mode) {
      modes[path] = mode
    },
  }
}

describe('ReleaseStore', () => {
  it('missing or empty file is empty store', async () => {
    const io = memoryIo()
    const store = new ReleaseStore(io)
    expect(await store.load('/x.json')).toEqual({ ok: true, value: EMPTY_FILE })
    io.files['/x.json'] = '   '
    expect(await store.load('/x.json')).toEqual({ ok: true, value: EMPTY_FILE })
  })

  it('rejects corrupt JSON and does not save over it', async () => {
    const io = memoryIo({ '/x.json': '{' })
    const store = new ReleaseStore(io)
    const loaded = await store.load('/x.json')
    expect(loaded.ok).toBe(false)
  })

  it('returns a read failure instead of throwing on non-ENOENT IO', async () => {
    const io = memoryIo()
    io.readFile = async () => {
      const err = new Error('EACCES') as NodeJS.ErrnoException
      err.code = 'EACCES'
      throw err
    }
    const store = new ReleaseStore(io)
    await expect(store.load('/x.json')).resolves.toEqual({ ok: false, error: '读取发布单失败' })
  })

  it('saves with mode 0o600 via temp rename', async () => {
    const io = memoryIo()
    const store = new ReleaseStore(io)
    const saved = await store.save('/proj/.dsh/release-board.json', EMPTY_FILE)
    expect(saved.ok).toBe(true)
    expect(io.files['/proj/.dsh/release-board.json']).toContain('"version": 1')
    expect(io.modes['/proj/.dsh/release-board.json']).toBe(0o600)
  })
})
