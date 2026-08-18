import { useState, type FormEvent } from 'react'
import { liveAnswer, type LiveSnapshot } from './api.ts'

export function OtpForm(props: { live: LiveSnapshot; onLive: (live: LiveSnapshot) => void }) {
  const [otp, setOtp] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const prompt = props.live.prompt

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (otp.trim() === '') return
    setBusy(true)
    setError(null)
    try {
      props.onLive(await liveAnswer(otp.trim()))
      setOtp('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const pick = async (value: string): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      props.onLive(await liveAnswer(value))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  if (prompt?.kind === 'sms') {
    return (
      <form className="sx_otp" onSubmit={(event) => { void submit(event) }}>
        <p className="sx_otpTitle">输入短信 / OTP</p>
        {props.live.alias !== undefined && <p className="sx_hint">{props.live.alias}</p>}
        {error !== null && <p className="sx_error">{error}</p>}
        <input
          className="sx_otpInput"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          value={otp}
          onChange={(event) => { setOtp(event.target.value) }}
          placeholder="••••••"
        />
        <button type="submit" className="sx_primary" disabled={busy || otp.trim() === ''}>提交</button>
      </form>
    )
  }

  if (prompt?.kind === 'host') {
    return (
      <div className="sx_hosts">
        <p className="sx_otpTitle">选择主机</p>
        <p className="sx_hint">点下面的机器，或直接输入序号 / IP</p>
        {error !== null && <p className="sx_error">{error}</p>}
        {(prompt.rows ?? []).map((row) => (
          <button key={row.index} type="button" className="sx_hostBtn" disabled={busy} onClick={() => { void pick(row.index) }}>
            {row.index}. {row.name}{row.ip !== undefined ? `  ${row.ip}` : ''}
          </button>
        ))}
        <form onSubmit={(event) => { void submit(event) }}>
          <input
            className="sx_otpInput"
            value={otp}
            onChange={(event) => { setOtp(event.target.value) }}
            placeholder="序号或 10.20.32.1"
          />
          <button type="submit" className="sx_primary" disabled={busy || otp.trim() === ''}>连接</button>
        </form>
      </div>
    )
  }

  return null
}
