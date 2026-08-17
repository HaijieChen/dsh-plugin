import { useCallback, useEffect, useRef, useState } from 'react'
import { cancelLogin, fetchStatus, refreshStatus, startLogin } from './api.ts'
import { badgeTone, formatBadgeLabel } from '../format.ts'
import { emptySnapshot } from '../parse.ts'
import { didTurnIdle } from '../turn.ts'
import { ensureCss } from './styles.ts'
import type { UsageSnapshot } from '../types.ts'

interface BadgeProps {
  useSession?: (select: (session: { running: boolean }) => boolean) => boolean
}

export function CodexUsageBadge(props: BadgeProps = {}) {
  ensureCss()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [snapshot, setSnapshot] = useState<UsageSnapshot>(() => emptySnapshot('unavailable', '加载中…'))
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = props.useSession?.((session) => session.running) ?? false
  const previousRunning = useRef(running)

  const load = useCallback(async (mode: 'status' | 'refresh' = 'status') => {
    try {
      const next = mode === 'refresh' ? await refreshStatus() : await fetchStatus()
      setSnapshot(next)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : '请求失败')
    }
  }, [])

  useEffect(() => {
    void load()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [load])

  useEffect(() => {
    if (didTurnIdle(previousRunning.current, running)) void load('refresh')
    previousRunning.current = running
  }, [load, running])

  useEffect(() => {
    if (!open) return
    const onPointer = (event: MouseEvent) => {
      if (rootRef.current?.contains(event.target as Node) !== true) setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    return () => document.removeEventListener('mousedown', onPointer)
  }, [open])

  useEffect(() => {
    if (snapshot.status !== 'logging-in') return
    const timer = window.setInterval(() => {
      void load()
    }, 2000)
    return () => window.clearInterval(timer)
  }, [load, snapshot.status])

  const nowIso = new Date().toISOString()
  const label = formatBadgeLabel(snapshot, nowIso)
  const tone = snapshot.status === 'ok' && snapshot.primary !== null ? badgeTone(snapshot.primary.percent) : 'normal'
  const stale = snapshot.status === 'ok' && snapshot.message !== null

  const run = async (work: () => Promise<UsageSnapshot & { started?: boolean; error?: string }>) => {
    setBusy(true)
    try {
      const next = await work()
      if (next.started === false && next.error !== undefined) setError(next.error)
      else setError(null)
      setSnapshot(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : '请求失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="cu_root" ref={rootRef}>
      <button
        type="button"
        className="cu_badge"
        data-tone={tone}
        data-stale={stale ? 'true' : 'false'}
        title={snapshot.message ?? label}
        onClick={() => setOpen(value => !value)}
      >
        {label}
      </button>
      {open ? (
        <div className="cu_pop" role="dialog" aria-label="Codex 订阅额度">
          <p className="cu_title">Codex 订阅额度</p>
          {snapshot.status === 'ok' ? (
            <>
              {snapshot.email !== null ? <p className="cu_row"><span>账号</span><span>{snapshot.email}</span></p> : null}
              {snapshot.windows.map(window => (
                <p className="cu_row" key={window.id}>
                  <span>{window.label}</span>
                  <span>{window.percent}%{window.resetsAt === null ? '' : ` · ${new Date(window.resetsAt).toLocaleString()}`}</span>
                </p>
              ))}
              <p className="cu_row"><span>刷新于</span><span>{snapshot.fetchedAt === null ? '--' : new Date(snapshot.fetchedAt).toLocaleString()}</span></p>
            </>
          ) : null}
          {snapshot.status === 'logging-in' ? <p className="cu_hint">等待浏览器确认…</p> : null}
          {snapshot.status === 'logged-out' || snapshot.status === 'expired' ? (
            <p className="cu_hint">将打开系统浏览器完成 ChatGPT 授权，登录态写入 ~/.codex/auth.json。</p>
          ) : null}
          {snapshot.status === 'unavailable' ? <p className="cu_hint">{snapshot.message ?? '暂时无法读取额度'}</p> : null}
          {error !== null ? <p className="cu_error">{error}</p> : null}
          {snapshot.status === 'ok' && snapshot.message !== null ? <p className="cu_error">{snapshot.message}</p> : null}
          <div className="cu_actions">
            {snapshot.status === 'logging-in' ? (
              <button type="button" className="cu_btn" disabled={busy} onClick={() => void run(cancelLogin)}>取消</button>
            ) : null}
            {snapshot.status === 'logged-out' || snapshot.status === 'expired' ? (
              <button type="button" className="cu_primary" disabled={busy} onClick={() => void run(startLogin)}>登录 Codex</button>
            ) : null}
            {snapshot.status === 'ok' || snapshot.status === 'unavailable' ? (
              <button type="button" className="cu_btn" disabled={busy} onClick={() => void run(refreshStatus)}>刷新</button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
