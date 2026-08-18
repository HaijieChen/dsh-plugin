import { useCallback, useEffect, useState, type FormEvent } from 'react'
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
  alias: '',
  host: '',
  port: '60022',
  user: '',
  keyPath: '',
  passphrase: '',
  defaultTarget: '',
  editing: false,
})

function fromHost(host: HostSummary): FormState {
  return {
    alias: host.alias,
    host: host.host,
    port: String(host.port),
    user: host.user,
    keyPath: host.keyPath,
    passphrase: '',
    defaultTarget: host.defaultTarget ?? '',
    editing: true,
  }
}

export function HostsPanel() {
  const [hosts, setHosts] = useState<HostSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState<FormState | null>(null)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [assetName, setAssetName] = useState('')
  const [assetIp, setAssetIp] = useState('')

  const load = useCallback(async () => {
    try {
      setHosts(await listHosts())
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (form === null) return
    const port = Number(form.port)
    setBusy(true)
    try {
      await upsertHost(form.alias.trim(), {
        host: form.host.trim(),
        user: form.user.trim(),
        keyPath: form.keyPath.trim(),
        port: Number.isInteger(port) ? port : undefined,
        ...(form.passphrase !== '' || !form.editing ? { passphrase: form.passphrase } : {}),
        defaultTarget: form.defaultTarget,
      })
      setForm(null)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (alias: string): Promise<void> => {
    if (!window.confirm(`删除堡垒机 ${alias}？`)) return
    try {
      await deleteHost(alias)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  return (
    <div className="sx_panel">
      <div className="sx_head">
        <h2 className="sx_title">堡垒机</h2>
        <span className="sx_spacer" />
        <button type="button" className="sx_primary" onClick={() => { setForm(emptyForm()) }}>添加</button>
      </div>
      <p className="sx_hint">点资源机设为下次直连。验证码在对话里填。</p>
      {error !== null && <p className="sx_error">{error}</p>}
      {form !== null && (
        <form className="sx_form" onSubmit={(event) => { void save(event) }}>
          <label htmlFor="sx-alias">别名</label>
          <input id="sx-alias" required value={form.alias} disabled={form.editing} onChange={(event) => { setForm({ ...form, alias: event.target.value }) }} />
          <label htmlFor="sx-host">地址</label>
          <input id="sx-host" required value={form.host} onChange={(event) => { setForm({ ...form, host: event.target.value }) }} />
          <label htmlFor="sx-port">端口</label>
          <input id="sx-port" required value={form.port} onChange={(event) => { setForm({ ...form, port: event.target.value }) }} />
          <label htmlFor="sx-user">用户</label>
          <input id="sx-user" required value={form.user} onChange={(event) => { setForm({ ...form, user: event.target.value }) }} />
          <label htmlFor="sx-key">密钥路径</label>
          <input id="sx-key" placeholder="可选；不填则用 ssh-agent / ~/.ssh 默认钥" value={form.keyPath} onChange={(event) => { setForm({ ...form, keyPath: event.target.value }) }} />
          <label htmlFor="sx-pass">密钥口令</label>
          <input id="sx-pass" type="password" placeholder={form.editing ? '留空则保留原口令' : '可选'} value={form.passphrase} onChange={(event) => { setForm({ ...form, passphrase: event.target.value }) }} />
          <label htmlFor="sx-target">默认目标</label>
          <input id="sx-target" placeholder="主机名或 IP，可选" value={form.defaultTarget} onChange={(event) => { setForm({ ...form, defaultTarget: event.target.value }) }} />
          <div className="sx_formFoot">
            <button type="button" className="sx_btn" onClick={() => { setForm(null) }}>取消</button>
            <button type="submit" className="sx_primary" disabled={busy}>{busy ? '保存中…' : '保存'}</button>
          </div>
        </form>
      )}
      {hosts === null && error === null && <p className="sx_empty">加载中…</p>}
      {hosts !== null && hosts.length === 0 && form === null && <p className="sx_empty">还没有堡垒机。点「添加」或让 Agent 调用 sshx_add。</p>}
      {hosts !== null && hosts.length > 0 && hosts.map((host) => {
        const assets = [...(host.assets ?? [])].sort((left, right) => {
          const leftOn = host.defaultTarget === left.ip || host.defaultTarget === left.name
          const rightOn = host.defaultTarget === right.ip || host.defaultTarget === right.name
          if (leftOn !== rightOn) return leftOn ? -1 : 1
          return left.name.localeCompare(right.name)
        })
        const visible = assets.filter((asset) => {
          const needle = query.trim().toLowerCase()
          if (needle === '') return true
          return asset.name.toLowerCase().includes(needle) || (asset.ip ?? '').includes(needle)
        })
        return (
          <div key={host.alias} className="sx_hostBlock">
            <div className="sx_hostRow">
              <div>
                <strong>{host.alias}</strong>
                <span className="sx_hint"> {host.user}@{host.host}:{host.port}</span>
              </div>
              <div className="sx_actions">
                <button type="button" className="sx_btn" onClick={() => { setForm(fromHost(host)) }}>编辑</button>
                <button type="button" className="sx_danger" onClick={() => { void remove(host.alias) }}>删除</button>
              </div>
            </div>
            <div className="sx_assetHead">
              <span>资源机 {assets.length}</span>
              {host.defaultTarget !== undefined && <span className="sx_ok">下次直连 {host.defaultTarget}</span>}
              <span className="sx_spacer" />
              <button
                type="button"
                className="sx_btn"
                disabled={busy}
                onClick={() => {
                  void (async () => {
                    setBusy(true)
                    setError(null)
                    try {
                      await liveConnect(host.alias, undefined, true)
                    } catch (cause) {
                      setError(cause instanceof Error ? cause.message : String(cause))
                    } finally {
                      setBusy(false)
                    }
                  })()
                }}
              >
                刷新
              </button>
            </div>
            <input className="sx_search" placeholder="搜索资源机" value={query} onChange={(event) => { setQuery(event.target.value) }} />
            {assets.length === 0 && <p className="sx_hint">还没有资源机。点「刷新」走一次菜单，或手动添加。</p>}
            {visible.length > 0 && (
              <div className="sx_tableWrap">
                <table className="sx_table">
                  <thead>
                    <tr>
                      <th>名称</th>
                      <th>IP</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((asset) => {
                      const value = asset.ip ?? asset.name
                      const active = host.defaultTarget === value || host.defaultTarget === asset.name || host.defaultTarget === asset.ip
                      return (
                        <tr key={`${asset.index ?? ''}-${value}`} className={active ? 'sx_rowActive' : undefined}>
                          <td>{asset.name}</td>
                          <td className="sx_hint">{asset.ip ?? '—'}</td>
                          <td>
                            <button
                              type="button"
                              className={active ? 'sx_primary' : 'sx_btn'}
                              disabled={busy || active}
                              onClick={() => {
                                void (async () => {
                                  setBusy(true)
                                  try {
                                    await setDefaultTarget(host.alias, value)
                                    await load()
                                  } catch (cause) {
                                    setError(cause instanceof Error ? cause.message : String(cause))
                                  } finally {
                                    setBusy(false)
                                  }
                                })()
                              }}
                            >
                              {active ? '直连' : '设为直连'}
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {adding ? (
              <form
                className="sx_assetAdd"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (assetName.trim() === '') return
                  void (async () => {
                    setBusy(true)
                    try {
                      await addAsset(host.alias, {
                        name: assetName.trim(),
                        ...(assetIp.trim() === '' ? {} : { ip: assetIp.trim() }),
                      })
                      setAssetName('')
                      setAssetIp('')
                      setAdding(false)
                      await load()
                    } catch (cause) {
                      setError(cause instanceof Error ? cause.message : String(cause))
                    } finally {
                      setBusy(false)
                    }
                  })()
                }}
              >
                <input placeholder="名称" value={assetName} onChange={(event) => { setAssetName(event.target.value) }} />
                <input placeholder="IP" value={assetIp} onChange={(event) => { setAssetIp(event.target.value) }} />
                <button type="submit" className="sx_primary" disabled={busy || assetName.trim() === ''}>保存</button>
                <button type="button" className="sx_btn" onClick={() => { setAdding(false) }}>取消</button>
              </form>
            ) : (
              <button type="button" className="sx_btn" onClick={() => { setAdding(true) }}>添加资源机</button>
            )}
          </div>
        )
      })}
    </div>
  )
}
