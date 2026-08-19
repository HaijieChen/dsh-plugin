import { useEffect, useState } from 'react'
import { liveStatus, type LiveSnapshot } from './api.ts'
import { OtpForm } from './OtpForm.tsx'
import { ensureCss } from './styles.ts'

export function ChatOtpHost() {
  ensureCss()
  const [live, setLive] = useState<LiveSnapshot>({ status: 'idle' })

  useEffect(() => {
    let cancelled = false
    const tick = async () => {
      try {
        const next = await liveStatus()
        if (!cancelled) setLive(next)
      } catch {
        // A transient page/API failure must not remove the polling fallback.
      }
    }
    void tick()
    const timer = window.setInterval(() => { void tick() }, 400)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [])

  if (live.prompt === undefined) return null
  return (
    <div className="sx_chatOtp" data-dsh-sshx-otp="">
      <OtpForm live={live} onLive={setLive} />
    </div>
  )
}
