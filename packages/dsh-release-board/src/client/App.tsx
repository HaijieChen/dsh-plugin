import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  archiveItem,
  createEnv,
  createItem,
  deleteEnv,
  fetchSnapshot,
  renameEnv,
  reopenItem,
  updateItem,
} from './api.ts'
import { EMPTY_DRAFT, ItemForm, type ItemDraft } from './forms.tsx'
import type { PanelController } from './sidebar-entry.ts'
import type { ItemType, ReleaseFile, ReleaseItem } from '../types.ts'

export interface AppProps {
  controller: PanelController
  getWorkspace: () => string | undefined
}

const GROUPS: Array<{ type: ItemType; label: string }> = [
  { type: 'sql', label: 'SQL' },
  { type: 'env', label: '环境变量' },
  { type: 'other', label: '其他' },
]

const WORKSPACE_REQUIRED = '当前会话没有工作区，请先打开项目或配置 storePath'
const NO_WORKSPACE = '当前会话没有工作区，请先打开项目或配置 storePath。打开项目后点刷新即可编辑发布单。'

function isWorkspaceError(message: string): boolean {
  return message === WORKSPACE_REQUIRED || message.startsWith(WORKSPACE_REQUIRED)
}

export function App(props: AppProps) {
  const [open, setOpen] = useState(() => props.controller.isOpen())
  const [workspace, setWorkspace] = useState<string | undefined>()
  const [file, setFile] = useState<ReleaseFile>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [selectedEnvId, setSelectedEnvId] = useState<string>()
  const [newEnvName, setNewEnvName] = useState('')
  const [renamingId, setRenamingId] = useState<string>()
  const [renameValue, setRenameValue] = useState('')
  const [editingId, setEditingId] = useState<string>()
  const [formEpoch, setFormEpoch] = useState(0)
  const requestGen = useRef(0)
  const seenWorkspace = useRef<string | undefined>(undefined)

  useEffect(() => props.controller.subscribe(() => {
    setOpen(props.controller.isOpen())
  }), [props.controller])

  const applySnapshot = useCallback((next: ReleaseFile) => {
    setFile(next)
    setSelectedEnvId((current) => {
      if (current && next.environments.some(env => env.id === current)) return current
      return next.environments[0]?.id
    })
    setEditingId((current) => current && next.items.some(item => item.id === current) ? current : undefined)
  }, [])

  const load = useCallback(async (cwd?: string) => {
    const nextWorkspace = cwd ?? props.getWorkspace()
    const gen = ++requestGen.current
    if (seenWorkspace.current !== nextWorkspace) {
      seenWorkspace.current = nextWorkspace
      setFile(undefined)
    }
    setWorkspace(nextWorkspace)
    setError(undefined)
    setBusy(true)
    try {
      const snap = await fetchSnapshot(nextWorkspace)
      if (gen !== requestGen.current) return
      applySnapshot(snap.file)
    } catch (err) {
      if (gen !== requestGen.current) return
      const message = err instanceof Error ? err.message : String(err)
      if (isWorkspaceError(message)) {
        setFile(undefined)
        setError(NO_WORKSPACE)
      } else {
        setError(message)
      }
    } finally {
      if (gen === requestGen.current) setBusy(false)
    }
  }, [applySnapshot, props])

  useEffect(() => {
    if (open) void load()
  }, [open, load])

  const runWrite = async (action: (cwd?: string) => Promise<{ file: ReleaseFile }>): Promise<boolean> => {
    const cwd = workspace ?? props.getWorkspace()
    setBusy(true)
    setError(undefined)
    try {
      const snap = await action(cwd)
      applySnapshot(snap.file)
      return true
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (isWorkspaceError(message)) {
        setFile(undefined)
        setError(NO_WORKSPACE)
      } else {
        setError(message)
      }
      return false
    } finally {
      setBusy(false)
    }
  }

  const selectedEnv = file?.environments.find(env => env.id === selectedEnvId)
  const openItems = useMemo(
    () => (file && selectedEnvId
      ? file.items.filter(item => item.envId === selectedEnvId && item.status === 'open')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      : []),
    [file, selectedEnvId],
  )
  const archivedItems = useMemo(
    () => (file && selectedEnvId
      ? file.items.filter(item => item.envId === selectedEnvId && item.status === 'archived')
        .sort((a, b) => (b.archivedAt ?? '').localeCompare(a.archivedAt ?? ''))
      : []),
    [file, selectedEnvId],
  )
  const editing = file?.items.find(item => item.id === editingId)

  const onCreate = async (draft: ItemDraft) => {
    if (!selectedEnvId) return
    const ok = await runWrite(cwd => createItem(toCreateInput(selectedEnvId, draft), cwd))
    if (ok) setFormEpoch(value => value + 1)
  }

  const onUpdate = async (draft: ItemDraft) => {
    if (!editingId) return
    const ok = await runWrite(cwd => updateItem(editingId, toUpdateInput(draft), cwd))
    if (ok) setEditingId(undefined)
  }

  return (
    <div className="rb-app">
      <header className="rb-header">
        <h1 className="rb-title">发布单</h1>
        <button type="button" className="rb-btn" disabled={busy} onClick={() => { void load() }}>刷新</button>
        <button type="button" className="rb-btn" onClick={() => { props.controller.close() }}>关闭</button>
      </header>
      {error === NO_WORKSPACE && !file && (
        <div className="rb-main">
          <p className="rb-hint">{NO_WORKSPACE}</p>
        </div>
      )}
      {(file || error !== NO_WORKSPACE) && (
        <div className="rb-body">
          <aside className="rb-envs">
            {(file?.environments ?? []).map(env => (
              <div key={env.id}>
                {renamingId === env.id ? (
                  <div className="rb-row">
                    <input
                      value={renameValue}
                      disabled={busy}
                      onChange={event => { setRenameValue(event.target.value) }}
                    />
                    <button
                      type="button"
                      className="rb-primary"
                      disabled={busy}
                      onClick={() => {
                        void runWrite(cwd => renameEnv(env.id, renameValue, cwd)).then((ok) => {
                          if (ok) setRenamingId(undefined)
                        })
                      }}
                    >
                      保存
                    </button>
                    <button type="button" className="rb-btn" onClick={() => { setRenamingId(undefined) }}>取消</button>
                  </div>
                ) : (
                  <div className="rb-env" data-active={env.id === selectedEnvId ? '' : undefined}>
                    <button
                      type="button"
                      className="rb-btn"
                      onClick={() => { setSelectedEnvId(env.id); setEditingId(undefined) }}
                    >
                      {env.name}
                    </button>
                    <span className="rb-env-actions">
                      <button
                        type="button"
                        className="rb-btn"
                        onClick={() => {
                          setRenamingId(env.id)
                          setRenameValue(env.name)
                        }}
                      >
                        改名
                      </button>
                      <button
                        type="button"
                        className="rb-btn"
                        onClick={() => {
                          if (!window.confirm(`确定删除环境「${env.name}」？`)) return
                          void runWrite(cwd => deleteEnv(env.id, cwd))
                        }}
                      >
                        删除
                      </button>
                    </span>
                  </div>
                )}
              </div>
            ))}
            <div className="rb-field">
              <label htmlFor="rb-new-env">新建环境</label>
              <input
                id="rb-new-env"
                value={newEnvName}
                disabled={busy}
                onChange={event => { setNewEnvName(event.target.value) }}
              />
            </div>
            <button
              type="button"
              className="rb-primary"
              disabled={busy || !newEnvName.trim()}
              onClick={() => {
                void runWrite(cwd => createEnv(newEnvName, cwd)).then((ok) => {
                  if (ok) setNewEnvName('')
                })
              }}
            >
              新建
            </button>
          </aside>
          <main className="rb-main">
            {error && error !== NO_WORKSPACE && <p className="rb-error">{error}</p>}
            {!file && !error && <p className="rb-hint">加载中…</p>}
            {file && !selectedEnv && <p className="rb-empty">还没有环境，请先在左侧新建。</p>}
            {selectedEnv && (
              <>
                {GROUPS.map(group => {
                  const items = openItems.filter(item => item.type === group.type)
                  return (
                    <section key={group.type} className="rb-group">
                      <h2 className="rb-group-title">{group.label}</h2>
                      {items.length === 0 && <p className="rb-empty">没有待办</p>}
                      {items.map(item => (
                        <ItemRow
                          key={item.id}
                          item={item}
                          disabled={busy}
                          onArchive={() => { void runWrite(cwd => archiveItem(item.id, cwd)) }}
                          onEdit={() => { setEditingId(item.id) }}
                        />
                      ))}
                    </section>
                  )
                })}
                <ItemForm
                  key={editing ? `edit-${editing.id}` : `new-${formEpoch}`}
                  initial={editing ? draftFromItem(editing) : EMPTY_DRAFT}
                  lockType={Boolean(editing)}
                  submitLabel={editing ? '保存修改' : '新建事项'}
                  disabled={busy}
                  onSubmit={editing ? onUpdate : onCreate}
                />
                {editing && (
                  <button type="button" className="rb-btn" onClick={() => { setEditingId(undefined) }}>取消编辑</button>
                )}
                <details className="rb-history" open>
                  <summary>历史</summary>
                  {archivedItems.length === 0 && <p className="rb-empty">没有历史事项</p>}
                  {archivedItems.map(item => (
                    <div key={item.id} className="rb-item">
                      <div className="rb-item-body">
                        <p className="rb-item-title">{item.title}</p>
                        <p className="rb-meta">{summarize(item)}</p>
                        {item.note && <p className="rb-note">{item.note}</p>}
                      </div>
                      <button
                        type="button"
                        className="rb-btn"
                        disabled={busy}
                        onClick={() => { void runWrite(cwd => reopenItem(item.id, cwd)) }}
                      >
                        反开
                      </button>
                    </div>
                  ))}
                </details>
              </>
            )}
          </main>
        </div>
      )}
    </div>
  )
}

function ItemRow(props: {
  item: ReleaseItem
  disabled?: boolean
  onArchive: () => void
  onEdit: () => void
}) {
  return (
    <div className="rb-item">
      <input
        type="checkbox"
        disabled={props.disabled}
        checked={false}
        onChange={() => { props.onArchive() }}
        aria-label={`归档 ${props.item.title}`}
      />
      <div className="rb-item-body">
        <p className="rb-item-title">{props.item.title}</p>
        <p className="rb-meta">{summarize(props.item)}</p>
        {props.item.note && <p className="rb-note">{props.item.note}</p>}
      </div>
      <button type="button" className="rb-btn" disabled={props.disabled} onClick={props.onEdit}>编辑</button>
    </div>
  )
}

function summarize(item: ReleaseItem): string {
  if (item.type === 'sql') {
    const statement = item.sql?.statement ?? ''
    const preview = statement.length > 80 ? `${statement.slice(0, 80)}…` : statement
    return item.sql?.database ? `${item.sql.database} · ${preview}` : preview
  }
  if (item.type === 'env') {
    const action = item.env?.action ?? 'set'
    return item.env?.key ? `${action} ${item.env.key}` : action
  }
  return item.other?.detail ?? ''
}

function draftFromItem(item: ReleaseItem): ItemDraft {
  return {
    type: item.type,
    title: item.title,
    note: item.note ?? '',
    statement: item.sql?.statement ?? '',
    database: item.sql?.database ?? '',
    key: item.env?.key ?? '',
    value: item.env?.value ?? '',
    action: item.env?.action ?? 'set',
    detail: item.other?.detail ?? '',
  }
}

function toCreateInput(envId: string, draft: ItemDraft) {
  return {
    envId,
    type: draft.type,
    title: draft.title,
    note: draft.note || undefined,
    statement: draft.type === 'sql' ? draft.statement : undefined,
    database: draft.type === 'sql' && draft.database ? draft.database : undefined,
    key: draft.type === 'env' ? draft.key : undefined,
    value: draft.type === 'env' && draft.action === 'set' ? draft.value : undefined,
    action: draft.type === 'env' ? draft.action : undefined,
    detail: draft.type === 'other' ? draft.detail : undefined,
  }
}

function toUpdateInput(draft: ItemDraft) {
  return {
    title: draft.title,
    note: draft.note,
    statement: draft.type === 'sql' ? draft.statement : undefined,
    database: draft.type === 'sql' ? draft.database : undefined,
    key: draft.type === 'env' ? draft.key : undefined,
    value: draft.type === 'env' ? draft.value : undefined,
    action: draft.type === 'env' ? draft.action : undefined,
    detail: draft.type === 'other' ? draft.detail : undefined,
  }
}
