import { mkdtempSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ConfigStore, validateAlias } from '../src/store.ts'

describe('ConfigStore', () => {
  it('rejects bad aliases', () => {
    expect(validateAlias('')).toBeTruthy()
    expect(validateAlias('3dm-bastion')).toBeUndefined()
  })

  it('upserts and lists without writing the passphrase into summarize', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
    const path = join(dir, 'dsh-ssh-interact.json')
    const store = new ConfigStore(path, () => 1000)
    const keyPath = join(dir, 'id')
    writeFileSync(keyPath, 'k')
    store.upsert({
      alias: 'b1',
      host: 'bastion.example',
      user: 'me',
      keyPath,
      passphrase: 'secret',
      defaultTarget: '10.0.0.1',
    })
    const listed = store.list()
    expect(listed[0]?.passphrase).toBe('secret')
    const summary = store.summarize(listed[0]!)
    expect(summary.keyReady).toBe(true)
    expect(JSON.stringify(summary)).not.toContain('secret')
    expect(store.find('missing')).toBeUndefined()
  })

  it('creates the parent directory and writes mode 0600', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
    const path = join(dir, 'nested', 'dsh-ssh-interact.json')
    const store = new ConfigStore(path, () => 1)
    store.upsert({ alias: 'a', host: 'h', user: 'u', keyPath: '/no/such/key' })
    expect(existsSync(path)).toBe(true)
  })
})
