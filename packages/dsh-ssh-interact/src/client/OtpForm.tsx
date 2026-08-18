import { useState, type FormEvent } from 'react'
import { liveAnswer, type LiveSnapshot } from './api.ts'

export function OtpForm(props: { live: LiveSnapshot; onLive: (live: LiveSnapshot) => void }) {
  const [otp, setOtp] = useState('')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const prompt = props.live.prompt

  const send = async (value: string): Promise<void> => {
    if (value.trim() === '' || busy) return
    setBusy(true)
    setError(null)
    try {
      props.onLive(await liveAnswer(value.trim()))
      setOtp('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    await send(otp)
  }

  if (prompt?.kind === 'sms') {
    return (
      <form className="sx_otp" onSubmit={(event) => { void submit(event) }}>
        <p className="sx_otpTitle">短信验证码</p>
        <p className="sx_hint">{props.live.alias ?? '堡垒机'} · 填完 6 位自动提交</p>
        {error !== null && <p className="sx_error">{error}</p>}
        <input
          className="sx_otpInput"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          maxLength={8}
          value={otp}
          onChange={(event) => {
            const next = event.target.value.replace(/\s+/g, '')
            setOtp(next)
            if (/^\d{6}$/.test(next)) void send(next)
          }}
          placeholder="000000"
        />
        <button type="submit" className="sx_primary" disabled={busy || otp.trim() === ''}>提交</button>
      </form>
    )
  }

  if (prompt?.kind === 'host') {
    const rows = (prompt.rows ?? []).filter((row) => {
      const needle = query.trim().toLowerCase()
      if (needle === '') return true
      return row.name.toLowerCase().includes(needle) || (row.ip ?? '').includes(needle) || row.index.includes(needle)
    })
    return (
      <div className="sx_otp">
        <p className="sx_otpTitle">选择资源机</p>
        <p className="sx_hint">点选一台，或输入序号 / IP</p>
        {error !== null && <p className="sx_error">{error}</p>}
        <input className="sx_search" placeholder="搜索" value={query} onChange={(event) => { setQuery(event.target.value) }} />
        <div className="sx_hosts">
          {rows.map((row) => (
            <button key={row.index} type="button" className="sx_hostBtn" disabled={busy} onClick={() => { void send(row.index) }}>
              <span className="sx_hostName">{row.name}</span>
              <span className="sx_hostMeta">{row.ip ?? `#${row.index}`}</span>
            </button>
          ))}
          {rows.length === 0 && <p className="sx_hint">没有匹配的资源机</p>}
        </div>
        <form className="sx_assetAdd" onSubmit={(event) => { void submit(event) }}>
          <input value={otp} onChange={(event) => { setOtp(event.target.value) }} placeholder="序号或 IP" />
          <button type="submit" className="sx_primary" disabled={busy || otp.trim() === ''}>连接</button>
        </form>
      </div>
    )
  }

  return null
}
