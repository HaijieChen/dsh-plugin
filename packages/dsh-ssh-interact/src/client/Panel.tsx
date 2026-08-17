import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  deleteHost,
  listHosts,
  liveAnswer,
  liveClose,
  liveConnect,
  liveStatus,
  upsertHost,
  type HostSummary,
  type LiveSnapshot,
} from './api.ts'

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
  const [live, setLive] = useState<LiveSnapshot>({ status: 'idle' })
  const [otp, setOtp] = useState('')

  const load = useCallback(async () => {
    try {
      setHosts(await listHosts())
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const refreshLive = useCallback(async () => {
    try {
      setLive(await liveStatus())
    } catch {
      // ignore poll errors
    }
  }, [])

  useEffect(() => {
    void refreshLive()
    const timer = window.setInterval(() => { void refreshLive() }, 500)
    return () => { window.clearInterval(timer) }
  }, [refreshLive])

  const connect = async (alias: string, target?: string): Promise<void> => {
    setBusy(true)
    setError(null)
    setOtp('')
    try {
      setLive(await liveConnect(alias, target))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const submitOtp = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (otp.trim() === '') return
    setBusy(true)
    try {
      setLive(await liveAnswer(otp.trim()))
      setOtp('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const pickHost = async (value: string): Promise<void> => {
    setBusy(true)
    try {
      setLive(await liveAnswer(value))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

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
        <p className="sx_hint">在这里连接并输入短信验证码，不必走聊天弹窗。</p>
        <span className="sx_spacer" />
        <button type="button" className="sx_primary" onClick={() => { setForm(emptyForm()) }}>添加</button>
      </div>
      {error !== null && <p className="sx_error">{error}</p>}
      {live.error !== undefined && <p className="sx_error">{live.error}</p>}
      {live.prompt?.kind === 'sms' && (
        <form className="sx_otp" onSubmit={(event) => { void submitOtp(event) }}>
          <p className="sx_otpTitle">输入短信 / OTP 验证码</p>
          {live.prompt.detail !== '' && <p className="sx_otpHint">{live.prompt.detail}</p>}
          <input
            className="sx_otpInput"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            value={otp}
            onChange={(event) => { setOtp(event.target.value) }}
            placeholder="••••••"
          />
          <div className="sx_formFoot">
            <button type="button" className="sx_btn" onClick={() => { void liveClose().then(setLive) }}>取消</button>
            <button type="submit" className="sx_primary" disabled={busy || otp.trim() === ''}>提交</button>
          </div>
        </form>
      )}
      {live.prompt?.kind === 'host' && (
        <div className="sx_hosts">
          <p className="sx_otpTitle">选择主机</p>
          {(live.prompt.rows ?? []).map((row) => (
            <button key={row.index} type="button" className="sx_hostBtn" disabled={busy} onClick={() => { void pickHost(row.index) }}>
              {row.index}. {row.name}{row.ip !== undefined ? `  ${row.ip}` : ''}
            </button>
          ))}
        </div>
      )}
      {live.status === 'ready' && (
        <p className="sx_ready">已连接 {live.alias}{live.target !== undefined ? ` → ${live.target}` : ''}。Agent 可用 sshx_exec。</p>
      )}
      {(live.status === 'connecting' || live.status === 'awaiting-sms' || live.status === 'awaiting-host') && live.prompt === undefined && (
        <p className="sx_hint">正在连接…</p>
      )}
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
      {hosts !== null && hosts.length > 0 && (
        <table className="sx_table">
          <thead>
            <tr>
              <th>别名</th>
              <th>地址</th>
              <th>用户</th>
              <th>密钥</th>
              <th>默认目标</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {hosts.map((host) => (
              <tr key={host.alias}>
                <td>{host.alias}</td>
                <td>{host.host}:{host.port}</td>
                <td>{host.user}</td>
                <td className={host.keyPath === '' || host.keyReady ? 'sx_ok' : 'sx_bad'}>
                  {host.keyPath === '' ? '默认/agent' : host.keyReady ? '就绪' : '缺失'}
                </td>
                <td>{host.defaultTarget ?? '—'}</td>
                <td>
                  <div className="sx_actions">
                    <button type="button" className="sx_primary" disabled={busy} onClick={() => { void connect(host.alias, host.defaultTarget) }}>连接</button>
                    <button type="button" className="sx_btn" onClick={() => { setForm(fromHost(host)) }}>编辑</button>
                    <button type="button" className="sx_danger" onClick={() => { void remove(host.alias) }}>删除</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
