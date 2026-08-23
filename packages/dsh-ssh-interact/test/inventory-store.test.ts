import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ConfigStore } from '../src/store.ts'

function fixture(now = 1_000) {
  const dir = mkdtempSync(join(tmpdir(), 'sshx-inventory-'))
  const path = join(dir, 'config.json')
  let clock = now
  const store = new ConfigStore(path, () => clock)
  return {
    dir,
    path,
    store,
    setNow(value: number) { clock = value },
  }
}

describe('transactional inventory store', () => {
  it('migrates untagged legacy assets conservatively and reports unknown freshness', () => {
    const { path, store } = fixture()
    writeFileSync(path, JSON.stringify({
      version: 1,
      hosts: [{
        alias: 'b1', host: 'bastion.example', port: 60022, user: 'me',
        createdAt: 1, updatedAt: 1,
        assets: [{ name: 'legacy', ip: '10.0.0.1', index: '7' }],
      }],
    }))

    const host = store.find('b1')
    expect(host?.assets).toEqual([
      { name: 'legacy', ip: '10.0.0.1', index: '7', provenance: 'legacy-preserved' },
    ])
    expect(host?.incarnation).toBe('legacy:b1:1')
    expect(host?.configRevision).toBe(1)
    expect(store.inventorySnapshot('b1', 24 * 60 * 60_000).status.freshness).toBe('unknown')
  })

  it('creates one mode-0600 exact backup before the first legacy metadata write', () => {
    const { path, store } = fixture()
    const backupPath = `${path}.pre-migration-v1.bak`
    const legacy = JSON.stringify({
      version: 1,
      hosts: [{
        alias: 'b1', host: 'bastion.example', port: 60022, user: 'me',
        createdAt: 1, updatedAt: 1,
        assets: [{ name: 'legacy', ip: '10.0.0.1', index: '7' }],
      }],
    })
    writeFileSync(path, legacy)

    const token = store.beginInventoryRefresh('b1')!

    expect(readFileSync(backupPath, 'utf8')).toBe(legacy)
    expect(statSync(backupPath).mode & 0o777).toBe(0o600)
    expect(store.commitInventory(token, [{ name: 'legacy', ip: '10.0.0.1' }], { complete: true }).ok).toBe(true)
    expect(readFileSync(backupPath, 'utf8')).toBe(legacy)
  })

  it('rejects a mismatched existing legacy backup before rewriting the source', () => {
    const { path, store } = fixture()
    const backupPath = `${path}.pre-migration-v1.bak`
    const legacy = JSON.stringify({
      version: 1,
      hosts: [{
        alias: 'b1', host: 'bastion.example', port: 60022, user: 'me',
        createdAt: 1, updatedAt: 1,
      }],
    })
    writeFileSync(path, legacy)
    writeFileSync(backupPath, '{"version":1')

    expect(() => store.beginInventoryRefresh('b1')).toThrow(/backup/i)
    expect(readFileSync(path, 'utf8')).toBe(legacy)
    expect(readFileSync(backupPath, 'utf8')).toBe('{"version":1')
  })

  it('keeps a valid earlier legacy backup after a later downgrade rewrite', () => {
    const { path, store } = fixture()
    const backupPath = `${path}.pre-migration-v1.bak`
    const legacy = JSON.stringify({
      version: 1,
      hosts: [{
        alias: 'b1', host: 'bastion.example', port: 60022, user: 'me',
        createdAt: 1, updatedAt: 1,
      }],
    })
    writeFileSync(path, legacy)
    store.beginInventoryRefresh('b1')
    const downgraded = JSON.parse(readFileSync(path, 'utf8')) as { hosts: Array<Record<string, unknown>> }
    delete downgraded.hosts[0]!.incarnation
    delete downgraded.hosts[0]!.configRevision
    writeFileSync(path, `${JSON.stringify(downgraded, null, 2)}\n`)

    expect(() => store.setDefaultTarget('b1', 'app')).not.toThrow()
    expect(readFileSync(backupPath, 'utf8')).toBe(legacy)
  })

  it('leaves the legacy source untouched when backup creation cannot succeed', () => {
    const { path, store } = fixture()
    const backupPath = `${path}.pre-migration-v1.bak`
    const legacy = JSON.stringify({
      version: 1,
      hosts: [{
        alias: 'b1', host: 'bastion.example', port: 60022, user: 'me',
        createdAt: 1, updatedAt: 1,
      }],
    })
    writeFileSync(path, legacy)
    mkdirSync(backupPath)

    expect(() => store.beginInventoryRefresh('b1')).toThrow()
    expect(readFileSync(path, 'utf8')).toBe(legacy)
  })

  it('reclassifies a uniquely rediscovered legacy identity as discovered', () => {
    const { path, store } = fixture()
    writeFileSync(path, JSON.stringify({
      version: 1,
      hosts: [{
        alias: 'b1', host: 'bastion.example', port: 60022, user: 'me',
        createdAt: 1, updatedAt: 1,
        assets: [{ name: 'legacy', ip: '10.0.0.1', index: '7' }],
      }],
    }))
    const token = store.beginInventoryRefresh('b1')!

    expect(store.commitInventory(token, [{ name: 'legacy', ip: '10.0.0.1' }], { complete: true }).ok).toBe(true)
    expect(store.find('b1')?.assets).toEqual([
      { name: 'legacy', ip: '10.0.0.1', provenance: 'discovered' },
    ])
  })

  it('distinguishes operator-managed, observed, and discovered rows', () => {
    const { store } = fixture()
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me' })
    store.addAsset('b1', { name: 'manual', ip: '10.0.0.1' })
    store.saveAssets('b1', [{ name: 'observed', ip: '10.0.0.2', index: '2' }])
    const token = store.beginInventoryRefresh('b1')!

    const committed = store.commitInventory(token, [
      { name: 'discovered', ip: '10.0.0.3', index: '3' },
    ], { complete: true })

    expect(committed).toEqual(expect.objectContaining({ ok: true, revision: 1, generation: token.generation }))
    expect(store.find('b1')?.assets).toEqual([
      { name: 'manual', ip: '10.0.0.1', provenance: 'operator-managed' },
      { name: 'discovered', ip: '10.0.0.3', provenance: 'discovered' },
    ])
  })

  it('does not guess ambiguous name-only manual enrichment or demote discovered rows', () => {
    const { store } = fixture()
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me' })
    store.addAsset('b1', { name: 'app' })
    const token = store.beginInventoryRefresh('b1')!
    store.commitInventory(token, [
      { name: 'app', ip: '10.0.0.1' },
      { name: 'app', ip: '10.0.0.2' },
    ], { complete: true })

    expect(store.find('b1')?.assets).toEqual([
      { name: 'app', provenance: 'operator-managed' },
      { name: 'app', ip: '10.0.0.1', provenance: 'discovered' },
      { name: 'app', ip: '10.0.0.2', provenance: 'discovered' },
    ])

    store.saveAssets('b1', [{ name: 'renamed-observation', ip: '10.0.0.1' }])
    expect(store.find('b1')?.assets?.find((asset) => asset.ip === '10.0.0.1')?.provenance).toBe('discovered')
  })

  it('degrades malformed inventory metadata to unknown without bricking the store', () => {
    const fx = fixture()
    fx.store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me' })
    const raw = JSON.parse(readFileSync(fx.path, 'utf8')) as { hosts: Array<Record<string, unknown>> }
    raw.hosts[0]!.inventory = null
    writeFileSync(fx.path, `${JSON.stringify(raw, null, 2)}\n`)

    expect(fx.store.inventorySnapshot('b1', 1_000).status.freshness).toBe('unknown')
    expect(() => fx.store.setDefaultTarget('b1', 'app')).not.toThrow()
    expect(fx.store.find('b1')?.inventory).toBeUndefined()
  })

  it('uses exact TTL boundaries and fails closed for future metadata', () => {
    const fx = fixture(1_000)
    fx.store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me' })
    const token = fx.store.beginInventoryRefresh('b1')!
    fx.store.commitInventory(token, [{ name: 'app', ip: '10.0.0.1' }], { complete: true })

    expect(fx.store.inventorySnapshot('b1', 1_000).status.freshness).toBe('fresh')
    fx.setNow(2_000)
    expect(fx.store.inventorySnapshot('b1', 1_000).status.freshness).toBe('stale')
    fx.setNow(999)
    expect(fx.store.inventorySnapshot('b1', 1_000).status.freshness).toBe('unknown')
    expect(fx.store.inventorySnapshot('b1', 0).status.freshness).toBe('unknown')
  })

  it('invalidates discovered authority when gateway identity changes but preserves manual hints', () => {
    const fx = fixture(1_000)
    fx.store.upsert({ alias: 'b1', host: 'one.example', user: 'me' })
    fx.store.addAsset('b1', { name: 'manual', ip: '10.0.0.9' })
    const token = fx.store.beginInventoryRefresh('b1')!
    fx.store.commitInventory(token, [{ name: 'fresh', ip: '10.0.0.1' }], { complete: true })
    expect(fx.store.inventorySnapshot('b1', 10_000).status.freshness).toBe('fresh')

    fx.store.setDefaultTarget('b1', 'manual')
    expect(fx.store.inventorySnapshot('b1', 10_000).status.freshness).toBe('fresh')
    fx.store.upsert({ alias: 'b1', host: 'two.example', user: 'me' })

    expect(fx.store.find('b1')?.assets).toEqual([
      { name: 'manual', ip: '10.0.0.9', provenance: 'operator-managed' },
    ])
    expect(fx.store.find('b1')?.inventory).toBeUndefined()
    expect(fx.store.inventorySnapshot('b1', 10_000).status.freshness).toBe('unknown')
  })

  it('rejects incomplete, empty, stale-generation, and changed-host commits without replacement', () => {
    const { path, store } = fixture()
    store.upsert({ alias: 'b1', host: 'bastion.example', user: 'me' })
    store.addAsset('b1', { name: 'manual', ip: '10.0.0.1' })

    const incomplete = store.beginInventoryRefresh('b1')!
    const afterBegin = readFileSync(path, 'utf8')
    expect(store.commitInventory(incomplete, [{ name: 'partial', ip: '10.0.0.2' }], { complete: false }))
      .toEqual({ ok: false, reason: 'incomplete' })
    expect(readFileSync(path, 'utf8')).toBe(afterBegin)

    const empty = store.beginInventoryRefresh('b1')!
    expect(store.commitInventory(empty, [], { complete: true })).toEqual({ ok: false, reason: 'empty' })
    expect(store.commitInventory(empty, [{ name: '   ' }], { complete: true }))
      .toEqual({ ok: false, reason: 'empty' })

    const older = store.beginInventoryRefresh('b1')!
    const newer = store.beginInventoryRefresh('b1')!
    expect(store.commitInventory(newer, [{ name: 'new', ip: '10.0.0.3' }], { complete: true }).ok).toBe(true)
    expect(store.commitInventory(older, [{ name: 'old', ip: '10.0.0.4' }], { complete: true }))
      .toEqual({ ok: false, reason: 'stale-generation' })

    const changed = store.beginInventoryRefresh('b1')!
    store.upsert({ alias: 'b1', host: 'changed.example', user: 'me' })
    expect(store.commitInventory(changed, [{ name: 'wrong', ip: '10.0.0.5' }], { complete: true }))
      .toEqual({ ok: false, reason: 'config-changed' })
    expect(store.find('b1')?.assets?.map((asset) => asset.name)).toEqual(['manual'])
  })

  it('rejects an alias incarnation after delete and recreate', () => {
    const { store } = fixture()
    store.upsert({ alias: 'b1', host: 'one.example', user: 'me' })
    const token = store.beginInventoryRefresh('b1')!
    store.remove('b1')
    store.upsert({ alias: 'b1', host: 'two.example', user: 'me' })

    expect(store.commitInventory(token, [{ name: 'old', ip: '10.0.0.1' }], { complete: true }))
      .toEqual({ ok: false, reason: 'alias-recreated' })
  })

  it('rereads at commit time to preserve manual and unrelated-alias writes', () => {
    const fx = fixture()
    const otherWriter = new ConfigStore(fx.path, () => 1_500)
    fx.store.upsert({ alias: 'b1', host: 'one.example', user: 'me' })
    const token = fx.store.beginInventoryRefresh('b1')!
    otherWriter.addAsset('b1', { name: 'manual-during-refresh', ip: '10.0.0.9' })
    otherWriter.upsert({ alias: 'b2', host: 'two.example', user: 'me' })

    expect(fx.store.commitInventory(token, [{ name: 'fresh', ip: '10.0.0.2' }], { complete: true }).ok).toBe(true)
    expect(fx.store.find('b1')?.assets?.map((asset) => asset.name)).toEqual([
      'manual-during-refresh',
      'fresh',
    ])
    expect(fx.store.find('b2')?.host).toBe('two.example')
    expect(readdirSync(fx.dir).filter((name) => name.includes('.tmp'))).toEqual([])
  })

  it('keeps the authoritative file unchanged and cleans temp files when rename fails', () => {
    const fx = fixture()
    fx.store.upsert({ alias: 'b1', host: 'one.example', user: 'me' })
    const token = fx.store.beginInventoryRefresh('b1')!
    const before = readFileSync(fx.path, 'utf8')
    const failing = new ConfigStore(fx.path, () => 1_500, {
      rename() { throw new Error('rename failed') },
    })

    expect(() => failing.commitInventory(
      token,
      [{ name: 'fresh', ip: '10.0.0.2' }],
      { complete: true },
    )).toThrow('rename failed')
    expect(readFileSync(fx.path, 'utf8')).toBe(before)
    expect(readdirSync(fx.dir).filter((name) => name.includes('.tmp'))).toEqual([])
  })

  it('treats downgrade-stripped metadata as legacy and stale after re-upgrade', () => {
    const fx = fixture()
    fx.store.upsert({ alias: 'b1', host: 'one.example', user: 'me' })
    const token = fx.store.beginInventoryRefresh('b1')!
    fx.store.commitInventory(token, [{ name: 'fresh', ip: '10.0.0.2' }], { complete: true })

    const raw = JSON.parse(readFileSync(fx.path, 'utf8')) as {
      hosts: Array<Record<string, unknown> & { assets?: Array<Record<string, unknown>> }>
    }
    delete raw.hosts[0]!.inventory
    raw.hosts[0]!.assets?.forEach((asset) => { delete asset.provenance })
    writeFileSync(fx.path, `${JSON.stringify(raw, null, 2)}\n`)

    expect(fx.store.inventorySnapshot('b1', 60_000).status.freshness).toBe('unknown')
    expect(fx.store.find('b1')?.assets?.[0]?.provenance).toBe('legacy-preserved')
  })
})
