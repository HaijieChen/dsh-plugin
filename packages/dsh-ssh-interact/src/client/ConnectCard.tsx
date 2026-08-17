import { useEffect, useState, type FormEvent } from 'react'
import { liveAnswer, liveStatus, type LiveSnapshot } from './api.ts'
import { ensureCss } from './styles.ts'

interface ConnectCardProps {
  block: { kind?: string }
}

function isRunning(block: { kind?: string }): boolean {
  return !('kind' in block)
}

export function ConnectCard(props: ConnectCardProps) {
  ensureCss()
  const running = isRunning(props.block)
  const [live, setLive] = useState<LiveSnapshot>({ status: 'idle' })
  const [otp, setOtp] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!running) return
    let cancelled = false
    const tick = async () => {
      try {
        const next = await liveStatus()
        if (!cancelled) setLive(next)
      } catch {
        // ignore
      }
    }
    void tick()
    const timer = window.setInterval(() => { void tick() }, 400)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [running])

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (otp.trim() === '') return
    setBusy(true)
    setError(null)
    try {
      setLive(await liveAnswer(otp.trim()))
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
      setLive(await liveAnswer(value))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  if (!running) {
    return <div className="sx_card">堡垒机连接已结束</div>
  }

  return (
    <div className="sx_card">
      <p className="sx_otpTitle">堡垒机连接</p>
      {live.alias !== undefined && <p className="sx_hint">{live.alias} · {live.status}</p>}
      {error !== null && <p className="sx_error">{error}</p>}
      {live.error !== undefined && <p className="sx_error">{live.error}</p>}
      {live.prompt?.kind === 'sms' && (
        <form className="sx_otp" onSubmit={(event) => { void submit(event) }}>
          <p className="sx_otpTitle">输入短信 / OTP</p>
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
      )}
      {live.prompt?.kind === 'host' && (
        <div className="sx_hosts">
          <p className="sx_otpTitle">选择主机</p>
          {(live.prompt.rows ?? []).map((row) => (
            <button key={row.index} type="button" className="sx_hostBtn" disabled={busy} onClick={() => { void pick(row.index) }}>
              {row.index}. {row.name}{row.ip !== undefined ? `  ${row.ip}` : ''}
            </button>
          ))}
        </div>
      )}
      {live.prompt === undefined && live.status !== 'ready' && (
        <p className="sx_hint">正在连接，等待验证码提示…</p>
      )}
    </div>
  )
}
