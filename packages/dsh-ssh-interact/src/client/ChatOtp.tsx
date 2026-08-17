import { useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { liveStatus, type LiveSnapshot } from './api.ts'
import { OtpForm } from './OtpForm.tsx'
import { ensureCss } from './styles.ts'

const COLUMN = '[data-pane="conversation"], [class*="centerCol"]'

function conversationColumn(): HTMLElement | undefined {
  return document.querySelector<HTMLElement>(COLUMN) ?? undefined
}

function ChatOtpHost() {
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
  if (live.prompt === undefined) return null
  return (
    <div className="sx_chatOtp" data-dsh-sshx-otp="">
      <OtpForm live={live} onLive={setLive} />
    </div>
  )
}

export function mountChatOtp(): () => void {
  ensureCss()
  let root: Root | undefined
  let container: HTMLDivElement | undefined

  const ensure = (): void => {
    if (container !== undefined) {
      if (container.isConnected) return
      root?.unmount()
      root = undefined
      container.remove()
      container = undefined
    }
    const column = conversationColumn()
    if (column === undefined) return
    container = document.createElement('div')
    container.dataset.dshSshxOtpHost = ''
    column.appendChild(container)
    root = createRoot(container)
    root.render(<ChatOtpHost />)
  }

  const wait = new MutationObserver(() => { ensure() })
  wait.observe(document.body, { childList: true, subtree: true })
  ensure()
  return () => {
    wait.disconnect()
    root?.unmount()
    container?.remove()
  }
}
