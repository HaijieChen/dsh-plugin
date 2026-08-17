const CSS_ID = 'dsh-codex-usage/badge.css'

const css = `
.cu_root{position:relative;display:flex;align-items:center;height:100%}
.cu_badge{appearance:none;font:inherit;cursor:pointer;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:999px;padding:2px 8px;font-size:12px;line-height:18px;white-space:nowrap;max-width:220px;overflow:hidden;text-overflow:ellipsis}
.cu_badge:hover{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-label-dimmed)}
.cu_badge[data-tone=warn]{color:var(--dsw-static-amber-500, #b07600);border-color:var(--dsw-static-amber-400, #d69a3a)}
.cu_badge[data-tone=danger]{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.cu_badge[data-stale=true]{opacity:.55}
.cu_pop{position:absolute;right:0;bottom:calc(100% + 8px);width:280px;z-index:40;background:var(--dsw-alias-bg-layer-3);border:1px solid var(--dsw-alias-border-l2);border-radius:12px;padding:12px;box-shadow:0 8px 24px #0000001f;display:flex;flex-direction:column;gap:8px}
.cu_title{margin:0;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}
.cu_row{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);display:flex;justify-content:space-between;gap:8px}
.cu_hint{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}
.cu_error{margin:0;font-size:12px;color:var(--dsw-alias-state-error-primary)}
.cu_actions{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
.cu_btn,.cu_primary{appearance:none;font:inherit;cursor:pointer;border-radius:8px;padding:4px 12px;font-size:12px;line-height:1.5}
.cu_btn{border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary)}
.cu_primary{border:1px solid transparent;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3)}
.cu_btn:disabled,.cu_primary:disabled{opacity:.4;cursor:default}
`

export function ensureCss(): void {
  if (typeof document === 'undefined') return
  if (document.querySelector(`style[data-plugin-css=${JSON.stringify(CSS_ID)}]`)) return
  const tag = document.createElement('style')
  tag.dataset.plugin = 'dsh-codex-usage'
  tag.dataset.pluginCss = CSS_ID
  tag.textContent = css
  document.head.appendChild(tag)
}
