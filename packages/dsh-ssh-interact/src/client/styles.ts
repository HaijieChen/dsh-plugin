const CSS_ID = 'dsh-ssh-interact/panel.css'

const css = `
[data-pane='conversation'],
[class*='centerCol'] { position: relative; }

[data-dsh-sshx-view] {
  position: absolute; inset: 0; display: none; z-index: 61;
  background: var(--dsw-alias-bg-base);
}
html[data-dsh-sshx-active]:not([data-dsh-ssh-active]):not([data-dsh-taskboard-active]):not([data-dsh-vault-active]) [data-dsh-sshx-view] { display: block; }
html[data-dsh-sshx-active]:not([data-dsh-ssh-active]):not([data-dsh-taskboard-active]):not([data-dsh-vault-active]) [data-pane='conversation'] > :not([data-dsh-sshx-view]),
html[data-dsh-sshx-active]:not([data-dsh-ssh-active]):not([data-dsh-taskboard-active]):not([data-dsh-vault-active]) [class*='centerCol'] > :not([data-dsh-sshx-view]) { display: none !important; }

/* ── Sidebar entry ── */
.sx_entry {
  display: flex; align-items: center; gap: 8px; width: 100%; height: 32px;
  padding: 0 12px; background: transparent; border: none; border-radius: 8px;
  color: var(--dsw-alias-label-secondary); cursor: pointer; font-size: 13px; white-space: nowrap;
}
.sx_entry:hover { background: var(--dsw-specific-sidebar-nav-item-hover); color: var(--dsw-alias-label-primary); }
.sx_entry[data-active] { background: var(--dsw-specific-sidebar-nav-item-active); color: var(--dsw-alias-label-primary); font-weight: 600; }
.sx_entryIcon { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; }

/* ── Panel shell ── */
.sx_panel {
  display: flex; flex-direction: column; height: 100%; min-height: 0;
  padding: 12px 14px; gap: 8px;
  color: var(--dsw-alias-label-primary); overflow-y: auto;
  font-size: 13px;
}
.sx_head { display: flex; align-items: center; gap: 8px; flex: none; }
.sx_title { margin: 0; font-size: 15px; font-weight: 700; letter-spacing: -0.01em; }
.sx_hint { margin: 0; font-size: 11.5px; color: var(--dsw-alias-label-tertiary); line-height: 1.4; }
.sx_spacer { flex: 1; }
.sx_error { margin: 0; font-size: 12px; color: var(--dsw-alias-state-error-primary); padding: 6px 10px; border-radius: 6px; background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); }
.sx_empty { font-size: 12px; color: var(--dsw-alias-label-tertiary); padding: 20px 0; text-align: center; }

/* ── Buttons ── */
.sx_btn, .sx_primary, .sx_danger {
  appearance: none; font: inherit; cursor: pointer; border-radius: 6px;
  padding: 3px 10px; font-size: 11.5px; line-height: 1.6; transition: opacity .15s;
}
.sx_btn { border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-secondary); }
.sx_btn:hover { background: var(--dsw-specific-sidebar-nav-item-hover); }
.sx_primary { border: none; background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-layer-3); }
.sx_danger { border: 1px solid var(--dsw-alias-state-error-primary); background: transparent; color: var(--dsw-alias-state-error-primary); }
.sx_btn:disabled, .sx_primary:disabled { opacity: .35; cursor: default; }
.sx_link {
  appearance: none; font: inherit; font-size: 11.5px; cursor: pointer;
  background: none; border: none; padding: 2px 4px; border-radius: 4px;
  color: var(--dsw-alias-label-tertiary); transition: color .15s;
}
.sx_link:hover { color: var(--dsw-alias-label-primary); }
.sx_link:disabled { opacity: .35; cursor: default; }
.sx_dangerLink { color: var(--dsw-alias-state-error-primary); opacity: .6; }
.sx_dangerLink:hover { opacity: 1; }

/* ── Host card ── */
.sx_card2 {
  display: flex; flex-direction: column; gap: 6px;
  padding: 10px 0; border-bottom: 1px solid var(--dsw-alias-border-l2);
}
.sx_card2:last-child { border-bottom: none; }
.sx_addCard { padding: 10px 0; }
.sx_formHead { display: flex; align-items: center; justify-content: space-between; margin-bottom: 2px; }
.sx_emptyState { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 32px 0; }
.sx_hostRow { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.sx_hostInfo { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.sx_alias { font-size: 13px; font-weight: 600; }
.sx_addr { font-size: 11px; color: var(--dsw-alias-label-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sx_actions { display: flex; gap: 2px; flex: none; }

/* ── Forms ── */
.sx_form, .sx_inlineForm {
  display: flex; flex-direction: column; gap: 6px;
  padding: 10px 12px; border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2, color-mix(in srgb, var(--dsw-alias-label-primary) 3%, transparent));
}
.sx_formTitle { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary); margin-bottom: 2px; }
.sx_formGrid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.sx_form input, .sx_inlineForm input {
  font: inherit; font-size: 12px; padding: 5px 8px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary);
  width: 100%; box-sizing: border-box;
}
.sx_form input:focus, .sx_inlineForm input:focus { outline: none; border-color: var(--dsw-alias-label-secondary); }
.sx_formFoot { display: flex; justify-content: flex-end; gap: 6px; margin-top: 2px; }

/* ── Asset bar ── */
.sx_assetBar { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.sx_assetCount { font-weight: 500; }
.sx_badge {
  font-size: 10.5px; padding: 1px 6px; border-radius: 4px;
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #2f9e44) 12%, transparent);
  color: var(--dsw-alias-state-success-primary, #2f9e44); font-weight: 500;
  border: none; cursor: default;
}
.sx_ok { color: var(--dsw-alias-state-success-primary, #2f9e44); font-size: 11px; }

/* ── Asset list (replaces table) ── */
.sx_assetList { display: flex; flex-direction: column; gap: 1px; border-radius: 8px; overflow: hidden; border: 1px solid var(--dsw-alias-border-l2); }
.sx_assetRow {
  display: flex; align-items: center; gap: 8px; padding: 5px 10px;
  font-size: 12px; background: var(--dsw-alias-bg-base);
  border-bottom: 1px solid var(--dsw-alias-border-l2);
}
.sx_assetRow:last-child { border-bottom: none; }
.sx_assetOn { background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #2f9e44) 6%, transparent); }
.sx_assetName { font-weight: 500; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sx_assetIp { flex: 1; font-size: 11px; color: var(--dsw-alias-label-tertiary); font-family: var(--dsw-font-family-mono, monospace); }

/* ── Search & add ── */
.sx_search {
  font: inherit; font-size: 12px; padding: 4px 8px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary); width: 100%; box-sizing: border-box;
}
.sx_search:focus { outline: none; border-color: var(--dsw-alias-label-secondary); }
.sx_assetAdd { display: flex; gap: 6px; align-items: center; }
.sx_assetAdd input {
  font: inherit; font-size: 12px; padding: 4px 8px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary); flex: 1; min-width: 0;
}
.sx_addAsset {
  appearance: none; font: inherit; font-size: 11.5px; cursor: pointer;
  background: none; border: 1px dashed var(--dsw-alias-border-l2); border-radius: 6px;
  padding: 4px 0; width: 100%; color: var(--dsw-alias-label-tertiary);
  transition: all .15s;
}
.sx_addAsset:hover { border-color: var(--dsw-alias-label-secondary); color: var(--dsw-alias-label-primary); }

/* ── Chat OTP overlay ── */
.sx_card { padding: 8px 0; display: flex; flex-direction: column; gap: 10px; max-width: 440px; }
.sx_chatOtp {
  box-sizing: border-box;
  width: calc(100% - var(--dsh-composer-side-clearance, 16px) * 2);
  max-width: var(--dsh-composer-card-max-width, 780px);
  margin: 0 auto;
  padding: 0 8px;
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
