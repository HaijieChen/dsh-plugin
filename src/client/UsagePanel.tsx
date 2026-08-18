import { useCallback, useEffect, useState } from 'react'
import { cancelLogin, fetchStatus, refreshStatus, startLogin } from './api.ts'
import { badgeTone, formatRemainingLabel } from '../format.ts'
import { emptySnapshot } from '../parse.ts'
import type { UsageSnapshot } from '../types.ts'
import { ensurePanelCss } from './panel-styles.ts'

const CODEX_STATUS = '/plugins/dsh-codex-usage/status'
const CODEX_REFRESH = '/plugins/dsh-codex-usage/refresh'
const CODEX_LOGIN = '/plugins/dsh-codex-usage/login'
const CODEX_CANCEL = '/plugins/dsh-codex-usage/login/cancel'

interface CodexWindow {
  id: string
  label: string
  percent: number
  resetsAt: string | null
}

interface CodexSnapshot {
  status: UsageSnapshot['status']
  windows: CodexWindow[]
  primary: CodexWindow | null
  message: string | null
  fetchedAt: string | null
  email: string | null
  started?: boolean
  error?: string
}

type GrokView = UsageSnapshot & { started?: boolean; error?: string }

export function UsagePanel() {
  ensurePanelCss()
  const [grok, setGrok] = useState<GrokView>(() => emptySnapshot('unavailable', '加载中…'))
  const [codex, setCodex] = useState<CodexSnapshot | 'missing' | undefined>()
  const [busy, setBusy] = useState<'grok' | 'codex' | 'all' | null>(null)
  const nowIso = new Date().toISOString()

  const loadGrok = useCallback(async (mode: 'status' | 'refresh' = 'status') => {
    setGrok(mode === 'refresh' ? await refreshStatus() : await fetchStatus())
  }, [])

  const loadCodex = useCallback(async (mode: 'status' | 'refresh' = 'status') => {
    const next = await optionalJson<CodexSnapshot>(mode === 'refresh' ? CODEX_REFRESH : CODEX_STATUS, mode === 'refresh' ? 'POST' : 'GET')
    setCodex(next ?? 'missing')
  }, [])

  const loadAll = useCallback(async () => {
    await Promise.all([loadGrok(), loadCodex()])
  }, [loadCodex, loadGrok])

  useEffect(() => {
    void loadAll().catch(() => undefined)
  }, [loadAll])

  const runGrok = async (work: () => Promise<GrokView>) => {
    setBusy('grok')
    try {
      setGrok(await work())
    } finally {
      setBusy(null)
    }
  }

  const runCodex = async (work: () => Promise<CodexSnapshot | 'missing'>) => {
    setBusy('codex')
    try {
      setCodex(await work())
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="up_page">
      <div className="up_head">
        <h2 className="up_title">订阅额度</h2>
        <button
          type="button"
          className="up_btn"
          disabled={busy !== null}
          onClick={() => {
            setBusy('all')
            void Promise.all([loadGrok('refresh'), loadCodex('refresh')]).finally(() => setBusy(null))
          }}
        >
          全部刷新
        </button>
      </div>
      <p className="up_intro">Grok 与 Codex 的剩余额度。一轮对话结束后后台会更新，也可在这里手动刷新。</p>
      <ProviderCard
        name="Grok"
        busy={busy === 'grok' || busy === 'all'}
        status={grok.status}
        email={grok.email}
        message={grok.message}
        error={grok.error}
        lines={grok.status === 'ok' && grok.percent !== null
          ? [{ label: cycleLabel(grok.cycle), used: grok.percent, resetsAt: grok.resetsAt }]
          : []}
        nowIso={nowIso}
        onRefresh={() => void runGrok(() => refreshStatus())}
        onLogin={() => void runGrok(() => startLogin())}
        onCancel={() => void runGrok(() => cancelLogin())}
      />
      {codex === 'missing' || codex === undefined ? (
        <article className="up_card">
          <h3 className="up_name">Codex</h3>
          <p className="up_hint">{codex === undefined ? '加载中…' : '未安装 dsh-codex-usage，或用量接口不可用。'}</p>
        </article>
      ) : (
        <ProviderCard
          name="Codex"
          busy={busy === 'codex' || busy === 'all'}
          status={codex.status}
          email={codex.email}
          message={codex.message}
          error={codex.error}
          lines={codex.windows.map(window => ({ label: window.label, used: window.percent, resetsAt: window.resetsAt }))}
          nowIso={nowIso}
          onRefresh={() => void runCodex(async () => await optionalJson<CodexSnapshot>(CODEX_REFRESH, 'POST') ?? 'missing')}
          onLogin={() => void runCodex(async () => await optionalJson<CodexSnapshot>(CODEX_LOGIN, 'POST') ?? 'missing')}
          onCancel={() => void runCodex(async () => await optionalJson<CodexSnapshot>(CODEX_CANCEL, 'POST') ?? 'missing')}
        />
      )}
    </div>
  )
}

function cycleLabel(cycle: UsageSnapshot['cycle']): string {
  if (cycle === 'weekly') return '周额度'
  if (cycle === 'monthly') return '月额度'
  return '额度周期'
}

function ProviderCard(props: {
  name: string
  busy: boolean
  status: UsageSnapshot['status']
  email: string | null
  message: string | null
  error?: string
  lines: Array<{ label: string; used: number; resetsAt: string | null }>
  nowIso: string
  onRefresh: () => void
  onLogin: () => void
  onCancel: () => void
}) {
  return (
    <article className="up_card">
      <h3 className="up_name">{props.name}</h3>
      {props.email !== null ? <p className="up_meta">{props.email}</p> : null}
      {props.status === 'ok' ? props.lines.map(line => (
        <p className="up_row" key={line.label} data-tone={badgeTone(line.used)}>
          <span>{line.label}</span>
          <span>{formatRemainingLabel(line.used, line.resetsAt, props.nowIso)}</span>
        </p>
      )) : null}
      {props.status === 'logging-in' ? <p className="up_hint">等待浏览器确认…</p> : null}
      {props.status === 'logged-out' || props.status === 'expired' ? (
        <p className="up_hint">未登录。点按钮将打开系统浏览器完成授权。</p>
      ) : null}
      {props.status === 'unavailable' ? <p className="up_hint">{props.message ?? '暂时无法读取额度'}</p> : null}
      {props.error !== undefined ? <p className="up_error">{props.error}</p> : null}
      {props.status === 'ok' && props.message !== null ? <p className="up_error">{props.message}</p> : null}
      <div className="up_actions">
        {props.status === 'logging-in' ? (
          <button type="button" className="up_btn" disabled={props.busy} onClick={props.onCancel}>取消</button>
        ) : null}
        {props.status === 'logged-out' || props.status === 'expired' ? (
          <button type="button" className="up_primary" disabled={props.busy} onClick={props.onLogin}>登录 {props.name}</button>
        ) : null}
        {props.status === 'ok' || props.status === 'unavailable' ? (
          <button type="button" className="up_btn" disabled={props.busy} onClick={props.onRefresh}>刷新</button>
        ) : null}
      </div>
    </article>
  )
}

async function optionalJson<T>(path: string, method: 'GET' | 'POST'): Promise<T | null> {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { accept: 'application/json' },
  })
  if (response.status === 404) return null
  const value: unknown = await response.json().catch(() => undefined)
  if (!response.ok) {
    const message = typeof value === 'object' && value !== null && 'error' in value && typeof value.error === 'string'
      ? value.error
      : `HTTP ${response.status}`
    throw new Error(message)
  }
  return value as T
}
