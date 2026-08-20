import { useState, type FormEvent } from 'react'
import { liveAnswer, type LiveSnapshot } from './api.ts'

export function OtpForm(props: { sessionId: string; live: LiveSnapshot; onLive: (live: LiveSnapshot) => void }) {
  const [otp, setOtp] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const prompt = props.live.prompt

  const send = async (value: string): Promise<void> => {
    if (value.trim() === '' || busy) return
    setBusy(true)
    setError(null)
    try {
      props.onLive(await liveAnswer(props.sessionId, value.trim()))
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

  return null
}
