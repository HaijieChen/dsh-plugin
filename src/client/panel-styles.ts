const CSS_ID = 'dsh-grok-usage/panel.css'

const css = `
.up_page{max-width:720px;display:flex;flex-direction:column;gap:14px;color:var(--dsw-alias-label-primary)}
.up_head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.up_title{margin:0;font-size:18px;font-weight:600}
.up_intro{margin:0;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}
.up_card{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:8px}
.up_name{margin:0;font-size:15px;font-weight:600}
.up_meta{margin:0;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.up_row{margin:0;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-secondary);display:flex;justify-content:space-between;gap:12px}
.up_row[data-tone=warn]{color:var(--dsw-static-amber-500, #b07600)}
.up_row[data-tone=danger]{color:var(--dsw-alias-state-error-primary)}
.up_hint{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}
.up_error{margin:0;font-size:12px;color:var(--dsw-alias-state-error-primary)}
.up_actions{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
.up_btn,.up_primary{appearance:none;font:inherit;cursor:pointer;border-radius:8px;padding:4px 12px;font-size:12px;line-height:1.5}
.up_btn{border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary)}
.up_primary{border:1px solid transparent;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3)}
.up_btn:disabled,.up_primary:disabled{opacity:.4;cursor:default}
`

export function ensurePanelCss(): void {
  if (typeof document === 'undefined') return
  if (document.querySelector(`style[data-plugin-css=${JSON.stringify(CSS_ID)}]`)) return
  const tag = document.createElement('style')
  tag.dataset.plugin = 'dsh-grok-usage'
  tag.dataset.pluginCss = CSS_ID
  tag.textContent = css
  document.head.appendChild(tag)
}
