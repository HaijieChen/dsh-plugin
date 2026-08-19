const CSS_ID = 'dsh-grok-usage/banner.css'

const css = `
.ub_bar{display:flex;flex-direction:column;gap:6px;margin:0 0 8px;padding:8px 10px;border:1px solid var(--dsw-alias-state-error-primary);border-radius:10px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:1.5}
.ub_row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.ub_btn,.ub_primary{appearance:none;font:inherit;cursor:pointer;border-radius:8px;padding:3px 10px;font-size:12px;line-height:1.5}
.ub_btn{border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary)}
.ub_primary{border:1px solid transparent;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3)}
.ub_btn:disabled,.ub_primary:disabled{opacity:.4;cursor:default}
`

export function ensureBannerCss(): void {
  if (typeof document === 'undefined') return
  if (document.querySelector(`style[data-plugin-css=${JSON.stringify(CSS_ID)}]`)) return
  const tag = document.createElement('style')
  tag.dataset.plugin = 'dsh-grok-usage'
  tag.dataset.pluginCss = CSS_ID
  tag.textContent = css
  document.head.appendChild(tag)
}
