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

const CYCLE_LABEL = {
  weekly: '周额度',
  monthly: '月额度',
  unknown: '额度周期',
} as const

export function GrokUsageBadge(props: BadgeProps = {}) {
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
  const tone = snapshot.status === 'ok' && snapshot.percent !== null ? badgeTone(snapshot.percent) : 'normal'
  const stale = snapshot.status === 'ok' && snapshot.message !== null

  const run = async (work: () => Promise<UsageSnapshot & { started?: boolean; error?: string }>) => {
    setBusy(true)
    try {
      const next = await work()
      if (next.started === false && next.error !== undefined) {
        setError(next.error)
      } else {
        setError(null)
      }
      setSnapshot(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : '请求失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="gu_root" ref={rootRef}>
      <button
        type="button"
        className="gu_badge"
        data-tone={tone}
        data-stale={stale ? 'true' : 'false'}
        title={snapshot.message ?? label}
        onClick={() => setOpen(value => !value)}
      >
        {label}
      </button>
      {open ? (
        <div className="gu_pop" role="dialog" aria-label="Grok 订阅额度">
          <p className="gu_title">Grok 订阅额度</p>
          {snapshot.status === 'ok' ? (
            <>
              {snapshot.tier !== null ? <p className="gu_row"><span>档位</span><span>{snapshot.tier}</span></p> : null}
              {snapshot.email !== null ? <p className="gu_row"><span>账号</span><span>{snapshot.email}</span></p> : null}
              <p className="gu_row"><span>{CYCLE_LABEL[snapshot.cycle]}</span><span>{snapshot.percent ?? '--'}%</span></p>
              <p className="gu_row"><span>已用 / 总额</span><span>{formatAmount(snapshot.used)} / {formatAmount(snapshot.limit)}</span></p>
              <p className="gu_row"><span>重置</span><span>{snapshot.resetsAt === null ? '--' : new Date(snapshot.resetsAt).toLocaleString()}</span></p>
              <p className="gu_row"><span>刷新于</span><span>{snapshot.fetchedAt === null ? '--' : new Date(snapshot.fetchedAt).toLocaleString()}</span></p>
            </>
          ) : null}
          {snapshot.status === 'logging-in' ? <p className="gu_hint">等待浏览器确认…</p> : null}
          {snapshot.status === 'logged-out' || snapshot.status === 'expired' ? (
            <p className="gu_hint">将打开系统浏览器完成 xAI 授权，登录态写入 ~/.grok/auth.json。</p>
          ) : null}
          {snapshot.status === 'unavailable' ? <p className="gu_hint">{snapshot.message ?? '暂时无法读取额度'}</p> : null}
          {error !== null ? <p className="gu_error">{error}</p> : null}
          {snapshot.status === 'ok' && snapshot.message !== null ? <p className="gu_error">{snapshot.message}</p> : null}
          <div className="gu_actions">
            {snapshot.status === 'logging-in' ? (
              <button type="button" className="gu_btn" disabled={busy} onClick={() => void run(cancelLogin)}>取消</button>
            ) : null}
            {snapshot.status === 'logged-out' || snapshot.status === 'expired' ? (
              <button type="button" className="gu_primary" disabled={busy} onClick={() => void run(startLogin)}>登录 SuperGrok</button>
            ) : null}
            {snapshot.status === 'ok' || snapshot.status === 'unavailable' ? (
              <button type="button" className="gu_btn" disabled={busy} onClick={() => void run(refreshStatus)}>刷新</button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function formatAmount(value: number | null): string {
  if (value === null) return '--'
  if (value >= 1000) return `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}k`
  return String(value)
}
