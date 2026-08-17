import { useEffect, useState, type FormEvent } from 'react'
import type { EnvAction, ItemType } from '../types.ts'

export interface ItemDraft {
  type: ItemType
  title: string
  note: string
  statement: string
  database: string
  key: string
  value: string
  action: EnvAction
  detail: string
}

export const EMPTY_DRAFT: ItemDraft = {
  type: 'sql',
  title: '',
  note: '',
  statement: '',
  database: '',
  key: '',
  value: '',
  action: 'set',
  detail: '',
}

const TYPES: Array<{ type: ItemType; label: string }> = [
  { type: 'sql', label: 'SQL' },
  { type: 'env', label: '环境变量' },
  { type: 'other', label: '其他' },
]

export interface ItemFormProps {
  initial?: Partial<ItemDraft>
  lockType?: boolean
  submitLabel: string
  disabled?: boolean
  onSubmit: (draft: ItemDraft) => void | Promise<void>
}

export function ItemForm(props: ItemFormProps) {
  const [draft, setDraft] = useState<ItemDraft>({ ...EMPTY_DRAFT, ...props.initial })
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setDraft({ ...EMPTY_DRAFT, ...props.initial })
    setError(undefined)
  }, [props.initial])

  const patch = (partial: Partial<ItemDraft>) => {
    setDraft(current => ({ ...current, ...partial }))
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!draft.title.trim()) {
      setError('标题不能为空')
      return
    }
    if (draft.type === 'sql' && !draft.statement.trim()) {
      setError('SQL 语句不能为空')
      return
    }
    if (draft.type === 'env' && !draft.key.trim()) {
      setError('环境变量名不能为空')
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      await props.onSubmit(draft)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="rb-form" onSubmit={event => { void onSubmit(event) }}>
      <div className="rb-type">
        {TYPES.map(entry => (
          <button
            key={entry.type}
            type="button"
            className="rb-btn"
            data-active={draft.type === entry.type ? '' : undefined}
            disabled={props.lockType || props.disabled || busy}
            onClick={() => { patch({ type: entry.type }) }}
          >
            {entry.label}
          </button>
        ))}
      </div>
      <div className="rb-field">
        <label htmlFor="rb-title">标题</label>
        <input
          id="rb-title"
          value={draft.title}
          disabled={props.disabled || busy}
          onChange={event => { patch({ title: event.target.value }) }}
        />
      </div>
      {draft.type === 'sql' && (
        <>
          <div className="rb-field">
            <label htmlFor="rb-sql">SQL 语句</label>
            <textarea
              id="rb-sql"
              value={draft.statement}
              disabled={props.disabled || busy}
              onChange={event => { patch({ statement: event.target.value }) }}
            />
          </div>
          <div className="rb-field">
            <label htmlFor="rb-db">数据库（可选）</label>
            <input
              id="rb-db"
              value={draft.database}
              disabled={props.disabled || busy}
              onChange={event => { patch({ database: event.target.value }) }}
            />
          </div>
        </>
      )}
      {draft.type === 'env' && (
        <>
          <div className="rb-row">
            <div className="rb-field">
              <label htmlFor="rb-key">变量名</label>
              <input
                id="rb-key"
                value={draft.key}
                disabled={props.disabled || busy}
                onChange={event => { patch({ key: event.target.value }) }}
              />
            </div>
            <div className="rb-field">
              <label htmlFor="rb-action">操作</label>
              <select
                id="rb-action"
                value={draft.action}
                disabled={props.disabled || busy}
                onChange={event => { patch({ action: event.target.value as EnvAction }) }}
              >
                <option value="set">set</option>
                <option value="unset">unset</option>
              </select>
            </div>
          </div>
          {draft.action === 'set' && (
            <div className="rb-field">
              <label htmlFor="rb-value">值</label>
              <input
                id="rb-value"
                value={draft.value}
                disabled={props.disabled || busy}
                onChange={event => { patch({ value: event.target.value }) }}
              />
            </div>
          )}
        </>
      )}
      {draft.type === 'other' && (
        <div className="rb-field">
          <label htmlFor="rb-detail">说明</label>
          <textarea
            id="rb-detail"
            value={draft.detail}
            disabled={props.disabled || busy}
            onChange={event => { patch({ detail: event.target.value }) }}
          />
        </div>
      )}
      <div className="rb-field">
        <label htmlFor="rb-note">备注（可选）</label>
        <input
          id="rb-note"
          value={draft.note}
          disabled={props.disabled || busy}
          onChange={event => { patch({ note: event.target.value }) }}
        />
      </div>
      {error && <p className="rb-error">{error}</p>}
      <div className="rb-row">
        <button type="submit" className="rb-primary" disabled={props.disabled || busy}>{props.submitLabel}</button>
      </div>
    </form>
  )
}
