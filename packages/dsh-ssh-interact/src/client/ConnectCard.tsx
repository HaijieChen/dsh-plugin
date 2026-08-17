import { useEffect, useState } from 'react'
import { liveStatus, type LiveSnapshot } from './api.ts'
import { OtpForm } from './OtpForm.tsx'
import { ensureCss } from './styles.ts'

interface ConnectCardProps {
  block?: { kind?: string }
}

export function ConnectCard(props: ConnectCardProps) {
  ensureCss()
  const settled = props.block?.kind === 'tool-result'
  const [live, setLive] = useState<LiveSnapshot>({ status: 'idle' })

  useEffect(() => {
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
  }, [])

  if (live.prompt !== undefined) {
    return (
      <div className="sx_card">
        <OtpForm live={live} onLive={setLive} />
      </div>
    )
  }

  if (settled && live.status !== 'connecting' && live.status !== 'awaiting-sms' && live.status !== 'awaiting-host') {
    return <div className="sx_card">堡垒机连接已结束</div>
  }

  return (
    <div className="sx_card">
      <p className="sx_otpTitle">堡垒机连接</p>
      <p className="sx_hint">{live.alias ?? ''} {live.status === 'idle' ? '正在连接…' : live.status}</p>
      {live.error !== undefined && <p className="sx_error">{live.error}</p>}
    </div>
  )
}
