const CSS_ID = 'dsh-ssh-interact/panel.css'

const css = `
[data-pane='conversation'],
[class*='centerCol'] { position: relative; }

[data-dsh-sshx-view] {
  position: absolute; inset: 0; display: none; z-index: 61;
  background: var(--dsw-alias-bg-base);
}

html[data-dsh-sshx-active]:not([data-dsh-ssh-active]):not([data-dsh-taskboard-active]):not([data-dsh-vault-active]) [data-dsh-sshx-view] {
  display: block;
}
html[data-dsh-sshx-active]:not([data-dsh-ssh-active]):not([data-dsh-taskboard-active]):not([data-dsh-vault-active]) [data-pane='conversation'] > :not([data-dsh-sshx-view]),
html[data-dsh-sshx-active]:not([data-dsh-ssh-active]):not([data-dsh-taskboard-active]):not([data-dsh-vault-active]) [class*='centerCol'] > :not([data-dsh-sshx-view]) {
  display: none !important;
}

.sx_entry {
  display: flex; align-items: center; gap: 8px; width: 100%; height: 32px;
  padding: 0 12px; background: transparent; border: none; border-radius: 8px;
  color: var(--dsw-alias-label-secondary); cursor: pointer; font-size: 13px; white-space: nowrap;
}
.sx_entry:hover { background: var(--dsw-specific-sidebar-nav-item-hover); color: var(--dsw-alias-label-primary); }
.sx_entry[data-active] { background: var(--dsw-specific-sidebar-nav-item-active); color: var(--dsw-alias-label-primary); font-weight: 600; }
.sx_entryIcon { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; }

.sx_panel { display: flex; flex-direction: column; height: 100%; min-height: 0; padding: 14px 16px 16px; gap: 10px; color: var(--dsw-alias-label-primary); overflow: auto; }
.sx_head { display: flex; align-items: center; gap: 12px; flex: none; }
.sx_title { margin: 0; font-size: 16px; font-weight: 600; }
.sx_hint { margin: 0; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.sx_spacer { flex: 1; }
.sx_btn, .sx_primary, .sx_danger {
  appearance: none; font: inherit; cursor: pointer; border-radius: 8px; padding: 4px 12px; font-size: 12px;
}
.sx_btn { border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-secondary); }
.sx_primary { border: 1px solid transparent; background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-layer-3); }
.sx_danger { border: 1px solid var(--dsw-alias-state-error-primary); background: transparent; color: var(--dsw-alias-state-error-primary); }
.sx_btn:disabled, .sx_primary:disabled { opacity: .4; cursor: default; }

.sx_error { margin: 0; font-size: 12px; color: var(--dsw-alias-state-error-primary); }
.sx_empty { font-size: 13px; color: var(--dsw-alias-label-tertiary); padding: 24px 0; }
.sx_tableWrap { flex: 1; min-height: 0; overflow: auto; border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; }
.sx_table { width: 100%; border-collapse: collapse; font-size: 13px; }
.sx_table th, .sx_table td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--dsw-alias-border-l2); }
.sx_table th { color: var(--dsw-alias-label-tertiary); font-weight: 500; }
.sx_rowActive td { background: var(--dsw-specific-sidebar-nav-item-active, transparent); }
.sx_actions { display: flex; gap: 8px; }
.sx_ok { color: var(--dsw-alias-state-success-primary, #2f9e44); }
.sx_bad { color: var(--dsw-alias-state-error-primary); }

.sx_form {
  display: grid; grid-template-columns: 120px 1fr; gap: 10px 12px; align-items: center;
  max-width: 560px; padding: 16px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 12px;
}
.sx_form label { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.sx_form input {
  font: inherit; font-size: 13px; padding: 6px 8px; border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary);
}
.sx_formFoot { grid-column: 1 / -1; display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }

.sx_card { padding: 8px 0; display: flex; flex-direction: column; gap: 10px; max-width: 440px; }
.sx_chatOtp {
  position: absolute; left: 50%; bottom: 88px; z-index: 80;
  width: min(380px, calc(100% - 32px)); transform: translateX(-50%);
  filter: drop-shadow(0 8px 24px rgba(0,0,0,.18));
}
.sx_otp {
  padding: 16px; border-radius: 14px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base));
  display: flex; flex-direction: column; gap: 10px;
}
.sx_otpTitle { margin: 0; font-size: 14px; font-weight: 600; }
.sx_otpHint { margin: 0; font-size: 12px; color: var(--dsw-alias-label-tertiary); line-height: 1.5; white-space: pre-wrap; max-height: 72px; overflow: auto; }
.sx_otpInput {
  font: inherit; font-size: 22px; letter-spacing: 0.28em; text-align: center;
  padding: 10px 8px; border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary);
}
.sx_hosts { display: flex; flex-direction: column; gap: 6px; max-height: 240px; overflow: auto; }
.sx_hostBtn {
  appearance: none; font: inherit; text-align: left; cursor: pointer;
  display: flex; justify-content: space-between; gap: 12px; align-items: baseline;
  padding: 8px 10px; border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: transparent; color: var(--dsw-alias-label-primary);
}
.sx_hostName { font-size: 13px; }
.sx_hostMeta { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.sx_hostBtn:hover { background: var(--dsw-specific-sidebar-nav-item-hover); }
.sx_hostBtnActive { border-color: var(--dsw-alias-label-primary); font-weight: 600; }
.sx_hostBlock { display: flex; flex-direction: column; gap: 10px; padding: 12px 0; border-bottom: 1px solid var(--dsw-alias-border-l2); }
.sx_hostRow { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.sx_assetHead { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.sx_search, .sx_assetAdd input {
  font: inherit; font-size: 13px; padding: 6px 8px; border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary);
}
.sx_assetAdd { display: flex; gap: 8px; align-items: center; }
.sx_ready { font-size: 13px; color: var(--dsw-alias-state-success-primary, #2f9e44); }
`

export function ensureCss(): void {
  if (typeof document === 'undefined') return
  if (document.querySelector('style[data-plugin-css="dsh-ssh-interact/panel.css"]')) return
  const tag = document.createElement('style')
  tag.dataset.plugin = 'dsh-ssh-interact'
  tag.dataset.pluginCss = CSS_ID
  tag.textContent = css
  document.head.appendChild(tag)
}
