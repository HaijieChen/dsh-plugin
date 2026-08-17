const CSS_ID = 'dsh-release-board'

const css = `
[data-pane='conversation'],
[class*='centerCol'] {
  position: relative;
}

[data-dsh-release-board-view] {
  position: absolute;
  inset: 0;
  display: none;
  z-index: 60;
  background: var(--dsw-alias-bg-base);
}

html[data-dsh-release-board-active]:not([data-dsh-taskboard-active]):not([data-dsh-ssh-active]) [data-dsh-release-board-view] {
  display: block;
}

html[data-dsh-release-board-active]:not([data-dsh-taskboard-active]):not([data-dsh-ssh-active]) [data-pane='conversation'] > :not([data-dsh-release-board-view]),
html[data-dsh-release-board-active]:not([data-dsh-taskboard-active]):not([data-dsh-ssh-active]) [class*='centerCol'] > :not([data-dsh-release-board-view]) {
  display: none !important;
}

.rb-entry {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 32px;
  padding: 0 12px;
  background: transparent;
  border: none;
  border-radius: 8px;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  font-size: 13px;
  white-space: nowrap;
}
.rb-entry:hover {
  background: var(--dsw-specific-sidebar-nav-item-hover);
  color: var(--dsw-alias-label-primary);
}
.rb-entry[data-active] {
  background: var(--dsw-specific-sidebar-nav-item-active);
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
}
.rb-entry-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.rb-entry-label {
  overflow: hidden;
  text-overflow: ellipsis;
}
[data-dsh-frame][data-sidebar-collapsed] .rb-entry {
  justify-content: center;
  padding: 0;
  width: 100%;
}
[data-dsh-frame][data-sidebar-collapsed] .rb-entry-label {
  display: none;
}

.rb-app {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-family);
}
.rb-header {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
  padding: 14px 16px 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l2);
}
.rb-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  flex: 1;
}
.rb-body {
  display: flex;
  flex: 1;
  min-height: 0;
}
.rb-envs {
  width: 200px;
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-right: 1px solid var(--dsw-alias-border-l2);
  overflow: auto;
}
.rb-env {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 4px 4px 4px 0;
  border-radius: 8px;
}
.rb-env > .rb-btn {
  flex: 1;
  min-width: 0;
  text-align: left;
  border: none;
  justify-content: flex-start;
}
.rb-env[data-active] {
  background: var(--dsw-specific-sidebar-nav-item-active);
}
.rb-env[data-active] > .rb-btn {
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
}
.rb-env-actions {
  display: flex;
  gap: 4px;
  margin-left: auto;
}
.rb-main {
  flex: 1;
  min-width: 0;
  overflow: auto;
  padding: 12px 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.rb-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rb-group-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary);
}
.rb-item {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-3);
}
.rb-item-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.rb-item-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}
.rb-meta, .rb-note, .rb-empty, .rb-hint, .rb-error {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
}
.rb-error {
  color: var(--dsw-alias-state-error-primary);
}
.rb-history {
  border-top: 1px solid var(--dsw-alias-border-l2);
  padding-top: 8px;
}
.rb-history > summary {
  cursor: pointer;
  font-size: 13px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary);
}
.rb-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
}
.rb-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.rb-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  min-width: 140px;
}
.rb-field label {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.rb-field input, .rb-field textarea, .rb-field select {
  font: inherit;
  font-size: 13px;
  padding: 6px 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-specific-input-major);
  color: var(--dsw-alias-label-primary);
}
.rb-field textarea {
  min-height: 80px;
  resize: vertical;
}
.rb-btn, .rb-primary {
  appearance: none;
  font: inherit;
  cursor: pointer;
  border-radius: 8px;
  padding: 4px 12px;
  font-size: 12px;
  line-height: 1.5;
}
.rb-btn {
  border: 1px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
}
.rb-primary {
  border: 1px solid transparent;
  background: var(--dsw-alias-label-primary);
  color: var(--dsw-alias-bg-layer-3);
}
.rb-btn:disabled, .rb-primary:disabled {
  opacity: .4;
  cursor: default;
}
.rb-type {
  display: flex;
  gap: 6px;
}
.rb-type button[data-active] {
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
  border-color: var(--dsw-alias-label-primary);
}
`

export function ensureCss(): void {
  if (typeof document === 'undefined') return
  if (document.querySelector(`style[data-plugin-css="${CSS_ID}"]`)) return
  const tag = document.createElement('style')
  tag.dataset.pluginCss = CSS_ID
  tag.textContent = css
  document.head.appendChild(tag)
}
