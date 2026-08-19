import { useCallback, useEffect, useState } from 'react'
import { cancelLogin, fetchStatus, startLogin } from './api.ts'
import type { UsageSnapshot } from '../types.ts'
import { ensureBannerCss } from './banner-styles.ts'

const CODEX_STATUS = '/plugins/dsh-codex-usage/status'
const CODEX_LOGIN = '/plugins/dsh-codex-usage/login'
const CODEX_CANCEL = '/plugins/dsh-codex-usage/login/cancel'

interface CodexSnapshot {
  status: UsageSnapshot['status']
  message: string | null
}

export function AuthBanner() {
  ensureBannerCss()
  const [grok, setGrok] = useState<UsageSnapshot | undefined>()
  const [codex, setCodex] = useState<CodexSnapshot | undefined>()
  const [busy, setBusy] = useState<'grok' | 'codex' | null>(null)

  const load = useCallback(async () => {
    const [nextGrok, nextCodex] = await Promise.all([
      fetchStatus().catch(() => undefined),
      fetch(CODEX_STATUS, { credentials: 'same-origin', headers: { accept: 'application/json' } })
        .then(async (response) => response.ok ? await response.json() as CodexSnapshot : undefined)
        .catch(() => undefined),
    ])
    setGrok(nextGrok)
    setCodex(nextCodex)
  }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => {
      void load()
    }, 15_000)
    return () => window.clearInterval(timer)
  }, [load])

  const grokNeeds = grok?.status === 'expired' || grok?.status === 'logged-out' || grok?.status === 'logging-in'
  const codexNeeds = codex?.status === 'expired' || codex?.status === 'logged-out' || codex?.status === 'logging-in'
  if (!grokNeeds && !codexNeeds) return null

  return (
    <div className="ub_bar" role="status">
      {grokNeeds && grok !== undefined ? (
        <Prompt
          name="Grok"
          status={grok.status}
          message={grok.message}
          busy={busy === 'grok'}
          onLogin={() => {
            setBusy('grok')
            void startLogin().then(setGrok).finally(() => setBusy(null))
          }}
          onCancel={() => {
            setBusy('grok')
            void cancelLogin().then(setGrok).finally(() => setBusy(null))
          }}
        />
      ) : null}
      {codexNeeds && codex !== undefined ? (
        <Prompt
          name="Codex"
          status={codex.status}
          message={codex.message}
          busy={busy === 'codex'}
          onLogin={() => {
            setBusy('codex')
            void fetch(CODEX_LOGIN, { method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' } })
              .then(async (response) => setCodex(await response.json() as CodexSnapshot))
              .finally(() => setBusy(null))
          }}
          onCancel={() => {
            setBusy('codex')
            void fetch(CODEX_CANCEL, { method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' } })
              .then(async (response) => setCodex(await response.json() as CodexSnapshot))
              .finally(() => setBusy(null))
          }}
        />
      ) : null}
    </div>
  )
}

function Prompt(props: {
  name: string
  status: UsageSnapshot['status']
  message: string | null
  busy: boolean
  onLogin: () => void
  onCancel: () => void
}) {
  return (
    <div className="ub_row">
      <span>{props.message ?? `${props.name} 需要重新登录`}</span>
      {props.status === 'logging-in' ? (
        <button type="button" className="ub_btn" disabled={props.busy} onClick={props.onCancel}>取消</button>
      ) : (
        <button type="button" className="ub_primary" disabled={props.busy} onClick={props.onLogin}>登录 {props.name}</button>
      )}
    </div>
  )
}
