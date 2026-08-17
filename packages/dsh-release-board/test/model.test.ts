import { describe, expect, it } from 'vitest'
import {
  EMPTY_FILE,
  addItem,
  archiveItem,
  createEnvironment,
  deleteEnvironment,
  listItems,
  parseReleaseFile,
  renameEnvironment,
  reopenItem,
  updateItem,
} from '../src/model.ts'

const now = '2026-08-17T00:00:00.000Z'
const later = '2026-08-17T01:00:00.000Z'

function withEnv() {
  const created = createEnvironment(EMPTY_FILE, { id: 'e1', name: '测试', now })
  expect(created.ok).toBe(true)
  if (!created.ok) throw new Error('unreachable')
  return created.value
}

describe('parseReleaseFile', () => {
  it('accepts EMPTY_FILE shape', () => {
    const parsed = parseReleaseFile({ version: 1, environments: [], items: [] })
    expect(parsed).toEqual({ ok: true, value: EMPTY_FILE })
  })

  it('rejects missing version', () => {
    const parsed = parseReleaseFile({})
    expect(parsed.ok).toBe(false)
  })

  it('rejects version other than 1', () => {
    const parsed = parseReleaseFile({ version: 2, environments: [], items: [] })
    expect(parsed.ok).toBe(false)
  })
})

describe('environments', () => {
  it('creates, rejects empty and duplicate names', () => {
    const a = createEnvironment(EMPTY_FILE, { id: 'e1', name: ' 测试 ', now })
    expect(a.ok).toBe(true)
    if (!a.ok) return
    expect(a.value.environments[0]?.name).toBe('测试')
    expect(createEnvironment(a.value, { id: 'e2', name: '   ', now }).ok).toBe(false)
    expect(createEnvironment(a.value, { id: 'e2', name: '测试', now }).ok).toBe(false)
  })

  it('renames and rejects unknown id', () => {
    const file = withEnv()
    const renamed = renameEnvironment(file, { id: 'e1', name: '生产' })
    expect(renamed.ok).toBe(true)
    if (!renamed.ok) return
    expect(renamed.value.environments[0]?.name).toBe('生产')
    expect(renameEnvironment(file, { id: 'missing', name: 'x' }).ok).toBe(false)
  })

  it('refuses delete while open items exist', () => {
    const file = withEnv()
    const added = addItem(file, {
      id: 'i1', now, envId: 'e1', type: 'other', title: '检查日志', other: { detail: '看 error.log' },
    })
    expect(added.ok).toBe(true)
    if (!added.ok) return
    const denied = deleteEnvironment(added.value, { id: 'e1' })
    expect(denied.ok).toBe(false)
  })

  it('deletes env and cascades archived items', () => {
    const file = withEnv()
    const added = addItem(file, {
      id: 'i1', now, envId: 'e1', type: 'other', title: '检查日志',
    })
    expect(added.ok).toBe(true)
    if (!added.ok) return
    const archived = archiveItem(added.value, { id: 'i1', now: later })
    expect(archived.ok).toBe(true)
    if (!archived.ok) return
    const deleted = deleteEnvironment(archived.value, { id: 'e1' })
    expect(deleted.ok).toBe(true)
    if (!deleted.ok) return
    expect(deleted.value.environments).toEqual([])
    expect(deleted.value.items).toEqual([])
  })
})

describe('items', () => {
  it('requires sql.statement, env.key, set value, other title', () => {
    const file = withEnv()
    expect(addItem(file, { id: 'i1', now, envId: 'e1', type: 'sql', title: '迁移' }).ok).toBe(false)
    expect(addItem(file, { id: 'i1', now, envId: 'e1', type: 'env', title: '开关', env: { key: '', action: 'set', value: '1' } }).ok).toBe(false)
    expect(addItem(file, { id: 'i1', now, envId: 'e1', type: 'env', title: '开关', env: { key: 'FLAG', action: 'set' } }).ok).toBe(false)
    expect(addItem(file, { id: 'i1', now, envId: 'e1', type: 'other', title: '  ' }).ok).toBe(false)
    const sql = addItem(file, { id: 'i1', now, envId: 'e1', type: 'sql', title: '迁移', sql: { statement: 'alter table t add c int' } })
    expect(sql.ok).toBe(true)
  })

  it('archives, lists, and reopens; archive twice keeps archivedAt', () => {
    const file = withEnv()
    const added = addItem(file, { id: 'i1', now, envId: 'e1', type: 'other', title: '检查日志' })
    expect(added.ok).toBe(true)
    if (!added.ok) return
    const once = archiveItem(added.value, { id: 'i1', now: later })
    expect(once.ok).toBe(true)
    if (!once.ok) return
    expect(once.value.items[0]?.status).toBe('archived')
    expect(once.value.items[0]?.archivedAt).toBe(later)
    const twice = archiveItem(once.value, { id: 'i1', now: '2026-08-17T02:00:00.000Z' })
    expect(twice.ok).toBe(true)
    if (!twice.ok) return
    expect(twice.value.items[0]?.archivedAt).toBe(later)
    expect(listItems(twice.value, 'e1', 'open')).toEqual([])
    expect(listItems(twice.value, 'e1', 'archived')).toHaveLength(1)
    const reopened = reopenItem(twice.value, { id: 'i1', now: '2026-08-17T03:00:00.000Z' })
    expect(reopened.ok).toBe(true)
    if (!reopened.ok) return
    expect(reopened.value.items[0]?.status).toBe('open')
    expect(reopened.value.items[0]?.archivedAt).toBeUndefined()
  })

  it('rejects unknown env.action and does not persist', () => {
    const file = withEnv()
    const added = addItem(file, {
      id: 'i1',
      now,
      envId: 'e1',
      type: 'env',
      title: '开关',
      env: { key: 'FLAG', action: 'delete' as 'set', value: '1' },
    })
    expect(added.ok).toBe(false)
    expect(file.items).toEqual([])

    const created = addItem(file, {
      id: 'i1',
      now,
      envId: 'e1',
      type: 'env',
      title: '开关',
      env: { key: 'FLAG', action: 'set', value: '1' },
    })
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const updated = updateItem(created.value, {
      id: 'i1',
      now: later,
      env: { action: 'toggle' as 'set' },
    })
    expect(updated.ok).toBe(false)
    expect(created.value.items[0]?.env?.action).toBe('set')
    expect(created.value.items[0]?.env?.key).toBe('FLAG')
  })

  it('update cannot change type or envId and rejects unknown item', () => {
    const file = withEnv()
    const added = addItem(file, {
      id: 'i1', now, envId: 'e1', type: 'sql', title: '迁移', sql: { statement: 'select 1' },
    })
    expect(added.ok).toBe(true)
    if (!added.ok) return
    const updated = updateItem(added.value, { id: 'i1', now: later, title: '迁移2', note: '已在测试库跑过' })
    expect(updated.ok).toBe(true)
    if (!updated.ok) return
    expect(updated.value.items[0]?.title).toBe('迁移2')
    expect(updated.value.items[0]?.type).toBe('sql')
    expect(updated.value.items[0]?.envId).toBe('e1')
    expect(updateItem(added.value, { id: 'missing', now: later, title: 'x' }).ok).toBe(false)
  })
})
