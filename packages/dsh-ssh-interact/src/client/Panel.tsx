import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { addAsset, deleteHost, listHosts, liveConnect, setDefaultTarget, upsertHost, type HostSummary } from './api.ts'

interface FormState {
  alias: string
  host: string
  port: string
  user: string
  keyPath: string
  passphrase: string
  defaultTarget: string
  editing: boolean
}

const emptyForm = (): FormState => ({
  alias: '', host: '', port: '60022', user: '',
  keyPath: '', passphrase: '', defaultTarget: '', editing: false,
})

function fromHost(h: HostSummary): FormState {
  return {
    alias: h.alias, host: h.host, port: String(h.port), user: h.user,
    keyPath: h.keyPath, passphrase: '', defaultTarget: h.defaultTarget ?? '', editing: true,
  }
}

export function HostsPanel() {
  const [hosts, setHosts] = useState<HostSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState<FormState | null>(null)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [addingFor, setAddingFor] = useState<string | null>(null)
  const [assetName, setAssetName] = useState('')
  const [assetIp, setAssetIp] = useState('')
  const aliasRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try { setHosts(await listHosts()); setError(null) }
    catch (c) { setError(c instanceof Error ? c.message : String(c)) }
  }, [])

  useEffect(() => { void load() }, [load])

  const startAdd = (): void => {
    setForm(emptyForm())
    setShowAdvanced(false)
    setTimeout(() => aliasRef.current?.focus(), 50)
  }

  const save = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    if (!form) return
    const port = Number(form.port)
    setBusy(true)
    try {
      await upsertHost(form.alias.trim(), {
        host: form.host.trim(), user: form.user.trim(), keyPath: form.keyPath.trim(),
        port: Number.isInteger(port) ? port : undefined,
        ...(form.passphrase !== '' || !form.editing ? { passphrase: form.passphrase } : {}),
        defaultTarget: form.defaultTarget,
      })
      setForm(null); setShowAdvanced(false); await load()
    } catch (c) { setError(c instanceof Error ? c.message : String(c)) }
    finally { setBusy(false) }
  }

  const remove = async (alias: string): Promise<void> => {
    if (!window.confirm(`删除 ${alias}？`)) return
    try { await deleteHost(alias); await load() }
    catch (c) { setError(c instanceof Error ? c.message : String(c)) }
  }

  const doAddAsset = async (alias: string): Promise<void> => {
    if (assetName.trim() === '') return
    setBusy(true)
    try {
      await addAsset(alias, { name: assetName.trim(), ...(assetIp.trim() ? { ip: assetIp.trim() } : {}) })
      setAssetName(''); setAssetIp(''); setAddingFor(null); await load()
    } catch (c) { setError(c instanceof Error ? c.message : String(c)) }
    finally { setBusy(false) }
  }

  const doSetDefault = async (alias: string, value: string): Promise<void> => {
    setBusy(true)
    try { await setDefaultTarget(alias, value); await load() }
    catch (c) { setError(c instanceof Error ? c.message : String(c)) }
    finally { setBusy(false) }
  }

  const doRefresh = async (alias: string): Promise<void> => {
    setBusy(true); setError(null)
    try { await liveConnect(alias, undefined, true) }
    catch (c) { setError(c instanceof Error ? c.message : String(c)) }
    finally { setBusy(false) }
  }

  const cancelForm = (): void => { setForm(null); setShowAdvanced(false) }

  /* ── Add form (rendered as a card at the top of the list) ── */
  const addForm = form && !form.editing ? (
    <div className="sx_card2 sx_addCard">
      <div className="sx_formHead">
        <span className="sx_formTitle">添加堡垒机</span>
        <button type="button" className="sx_link" onClick={cancelForm}>取消</button>
      </div>
      <form className="sx_inlineForm" onSubmit={(e) => { void save(e) }}>
        <div className="sx_formGrid">
          <input ref={aliasRef} placeholder="别名 *" required value={form.alias} onChange={(e) => setForm({ ...form, alias: e.target.value })} />
          <input placeholder="用户 *" required value={form.user} onChange={(e) => setForm({ ...form, user: e.target.value })} />
        </div>
        <input placeholder="地址 *" required value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} />
        {showAdvanced && (
          <>
            <div className="sx_formGrid">
              <input placeholder="端口（默认 60022）" value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value })} />
              <input placeholder="密钥路径" value={form.keyPath} onChange={(e) => setForm({ ...form, keyPath: e.target.value })} />
            </div>
            <input type="password" placeholder="密钥口令" value={form.passphrase} onChange={(e) => setForm({ ...form, passphrase: e.target.value })} />
            <input placeholder="默认目标 IP" value={form.defaultTarget} onChange={(e) => setForm({ ...form, defaultTarget: e.target.value })} />
          </>
        )}
        <div className="sx_formFoot">
          {!showAdvanced && (
            <button type="button" className="sx_link" onClick={() => setShowAdvanced(true)}>高级选项</button>
          )}
          <span className="sx_spacer" />
          <button type="submit" className="sx_primary" disabled={busy}>{busy ? '…' : '添加'}</button>
        </div>
      </form>
    </div>
  ) : null

  return (
    <div className="sx_panel">
      <div className="sx_head">
        <h2 className="sx_title">堡垒机</h2>
        <span className="sx_spacer" />
        {!form && <button type="button" className="sx_primary" onClick={startAdd}>+ 添加</button>}
      </div>
      {error && <p className="sx_error">{error}</p>}

      {hosts === null && !error && <p className="sx_empty">加载中…</p>}
      {hosts?.length === 0 && !form && (
        <div className="sx_emptyState">
          <p className="sx_empty">还没有堡垒机</p>
          <button type="button" className="sx_primary" onClick={startAdd}>+ 添加第一个</button>
        </div>
      )}

      {/* Add form appears here — at the top of the card list */}
      {addForm}

      {hosts?.map((host) => {
        const assets = [...(host.assets ?? [])].sort((a, b) => {
          const aOn = host.defaultTarget === a.ip || host.defaultTarget === a.name
          const bOn = host.defaultTarget === b.ip || host.defaultTarget === b.name
          return aOn !== bOn ? (aOn ? -1 : 1) : a.name.localeCompare(b.name)
        })
        const q = query.trim().toLowerCase()
        const visible = q ? assets.filter(a => a.name.toLowerCase().includes(q) || (a.ip ?? '').includes(q)) : assets
        const isEditing = form?.alias === host.alias && form.editing

        return (
          <div key={host.alias} className="sx_card2">
            {/* Host header */}
            <div className="sx_hostRow">
              <div className="sx_hostInfo">
                <span className="sx_alias">{host.alias}</span>
                <span className="sx_addr">{host.user}@{host.host}:{host.port}</span>
              </div>
              <div className="sx_actions">
                {!isEditing && <button type="button" className="sx_link" onClick={() => { setForm(fromHost(host)); setShowAdvanced(false) }}>编辑</button>}
                <button type="button" className="sx_link sx_dangerLink" onClick={() => { void remove(host.alias) }}>删除</button>
              </div>
            </div>

            {/* Inline edit form */}
            {isEditing && form && (
              <form className="sx_inlineForm" onSubmit={(e) => { void save(e) }}>
                <div className="sx_formGrid">
                  <input placeholder="地址 *" value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} />
                  <input placeholder="端口" value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value })} />
                  <input placeholder="用户 *" value={form.user} onChange={(e) => setForm({ ...form, user: e.target.value })} />
                  <input placeholder="密钥路径" value={form.keyPath} onChange={(e) => setForm({ ...form, keyPath: e.target.value })} />
                </div>
                {showAdvanced && (
                  <>
                    <input type="password" placeholder="密钥口令（留空保留）" value={form.passphrase} onChange={(e) => setForm({ ...form, passphrase: e.target.value })} />
                    <input placeholder="默认目标 IP" value={form.defaultTarget} onChange={(e) => setForm({ ...form, defaultTarget: e.target.value })} />
                  </>
                )}
                <div className="sx_formFoot">
                  {!showAdvanced && (
                    <button type="button" className="sx_link" onClick={() => setShowAdvanced(true)}>高级选项</button>
                  )}
                  <span className="sx_spacer" />
                  <button type="button" className="sx_btn" onClick={cancelForm}>取消</button>
                  <button type="submit" className="sx_primary" disabled={busy}>{busy ? '…' : '保存'}</button>
                </div>
              </form>
            )}

            {/* Resource machines */}
            <div className="sx_assetBar">
              <span className="sx_assetCount">{assets.length} 台资源机</span>
              {host.defaultTarget && <span className="sx_badge">→ {host.defaultTarget}</span>}
              <span className="sx_spacer" />
              <button type="button" className="sx_link" disabled={busy} onClick={() => { void doRefresh(host.alias) }}>刷新</button>
            </div>

            {assets.length > 3 && (
              <input className="sx_search" placeholder="搜索…" value={query} onChange={(e) => setQuery(e.target.value)} />
            )}

            {visible.length > 0 && (
              <div className="sx_assetList">
                {visible.map((asset) => {
                  const val = asset.ip ?? asset.name
                  const on = host.defaultTarget === val || host.defaultTarget === asset.name || host.defaultTarget === asset.ip
                  return (
                    <div key={`${asset.index ?? ''}-${val}`} className={`sx_assetRow${on ? ' sx_assetOn' : ''}`}>
                      <span className="sx_assetName">{asset.name}</span>
                      <span className="sx_assetIp">{asset.ip ?? ''}</span>
                      <button
                        type="button"
                        className={on ? 'sx_badge' : 'sx_link'}
                        disabled={busy || on}
                        onClick={() => { void doSetDefault(host.alias, val) }}
                      >
                        {on ? '直连中' : '设为直连'}
                      </button>
                    </div>
                  )
                })}
              </div>
            )}

            {assets.length === 0 && <p className="sx_hint">点「刷新」走一次菜单自动发现，或手动添加</p>}

            {/* Add asset inline */}
            {addingFor === host.alias ? (
              <form className="sx_assetAdd" onSubmit={(e) => { e.preventDefault(); void doAddAsset(host.alias) }}>
                <input placeholder="名称 *" value={assetName} onChange={(e) => setAssetName(e.target.value)} autoFocus />
                <input placeholder="IP" value={assetIp} onChange={(e) => setAssetIp(e.target.value)} />
                <button type="submit" className="sx_primary" disabled={busy || !assetName.trim()}>+</button>
                <button type="button" className="sx_link" onClick={() => setAddingFor(null)}>取消</button>
              </form>
            ) : (
              <button type="button" className="sx_addAsset" onClick={() => { setAddingFor(host.alias); setAssetName(''); setAssetIp('') }}>+ 添加资源机</button>
            )}
          </div>
        )
      })}
    </div>
  )
}
