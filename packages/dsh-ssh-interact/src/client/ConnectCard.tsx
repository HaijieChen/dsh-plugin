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

  // When there's a pending prompt (SMS or host selection), show the interactive form
  if (live.prompt !== undefined) {
    return (
      <div className="sx_card">
        <OtpForm live={live} onLive={setLive} />
      </div>
    )
  }

  const label = live.status === 'ready'
    ? `已连接${live.target !== undefined ? ` ${live.target}` : ''}`
    : settled
      ? '连接已结束'
      : '正在连接…'

  return (
    <div className="sx_card">
      <p className="sx_otpTitle">堡垒机</p>
      <p className="sx_hint">{live.alias ?? ''} {label}</p>
      {live.error !== undefined && <p className="sx_error">{live.error}</p>}
    </div>
  )
}
