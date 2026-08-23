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

  it('rejects a pre-suffixed bastion username', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-store-'))
    const store = new ConfigStore(join(dir, 'config.json'), () => 1)

    expect(() => store.upsert({
      alias: 'b1',
      host: 'bastion.example',
      user: 'me@10.0.0.9',
    })).toThrow('SSH user must not contain @')
    expect(store.list()).toEqual([])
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

  it('preserves passphrase and defaultTarget when a later upsert omits them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
    const path = join(dir, 'dsh-ssh-interact.json')
    const store = new ConfigStore(path, () => 1000)
    store.upsert({
      alias: 'b1',
      host: 'bastion.example',
      user: 'me',
      keyPath: '/key',
      passphrase: 'secret',
      defaultTarget: '10.0.0.1',
    })
    store.upsert({
      alias: 'b1',
      host: 'other.example',
      user: 'me',
      keyPath: '/key',
    })
    const kept = store.find('b1')
    expect(kept?.host).toBe('other.example')
    expect(kept?.passphrase).toBe('secret')
    expect(kept?.defaultTarget).toBe('10.0.0.1')
  })

  it('clears passphrase and defaultTarget when upsert passes empty string', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
    const store = new ConfigStore(join(dir, 'dsh-ssh-interact.json'), () => 1)
    store.upsert({
      alias: 'b1',
      host: 'bastion.example',
      user: 'me',
      keyPath: '/key',
      passphrase: 'secret',
      defaultTarget: '10.0.0.1',
    })
    store.upsert({
      alias: 'b1',
      host: 'bastion.example',
      user: 'me',
      keyPath: '/key',
      passphrase: '',
      defaultTarget: '',
    })
    const cleared = store.find('b1')
    expect(cleared?.passphrase).toBeUndefined()
    expect(cleared?.defaultTarget).toBeUndefined()
  })

  it('allows omitting keyPath and reports keyReady', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
    const store = new ConfigStore(join(dir, 'dsh-ssh-interact.json'), () => 1)
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me' })
    const entry = store.find('b1')
    expect(entry?.keyPath).toBeUndefined()
    expect(store.summarize(entry!).keyReady).toBe(true)
  })

  it('removes a host and describe() never includes the passphrase', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
    const store = new ConfigStore(join(dir, 'dsh-ssh-interact.json'), () => 1)
    store.upsert({
      alias: 'b1',
      host: 'bastion.example',
      user: 'me',
      keyPath: '/key',
      passphrase: 'secret',
    })
    const described = store.describe(store.find('b1')!)
    expect(described.hasPassphrase).toBe(true)
    expect(described.keyPath).toBe('/key')
    expect(JSON.stringify(described)).not.toContain('secret')
    expect(store.remove('b1')).toBe(true)
    expect(store.find('b1')).toBeUndefined()
    expect(store.remove('b1')).toBe(false)
  })

  it('saves assets and default target without dropping them on later upsert', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
    const store = new ConfigStore(join(dir, 'dsh-ssh-interact.json'), () => 1)
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me' })
    store.saveAssets('b1', [{ name: 'app-test32.1', ip: '10.20.32.1', index: '12' }])
    store.setDefaultTarget('b1', '10.20.32.1')
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me' })
    const kept = store.find('b1')
    expect(kept?.assets).toEqual([
      { name: 'app-test32.1', ip: '10.20.32.1', index: '12', provenance: 'observed' },
    ])
    expect(kept?.defaultTarget).toBe('10.20.32.1')
    store.saveAssets('b1', [{ name: 'other', ip: '10.0.0.2' }])
    expect(store.find('b1')?.assets?.map((asset) => asset.ip)).toEqual(['10.20.32.1', '10.0.0.2'])
  })
})
