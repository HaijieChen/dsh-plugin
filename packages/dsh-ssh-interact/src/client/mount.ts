import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { PanelController } from './controller.ts'
import { HostsPanel } from './Panel.tsx'
import { ensureCss } from './styles.ts'

const COLUMN = '[data-pane="conversation"], [class*="centerCol"]'
const ACTIVE = 'data-dsh-sshx-active'
const ACTIVATE_EVENT = 'dsh-panel-activate'
const PANEL_NAME = 'ssh-interact'

function conversationColumn(): HTMLElement | undefined {
  return document.querySelector<HTMLElement>(COLUMN) ?? undefined
}

export function mountPanel(controller: PanelController): () => void {
  ensureCss()
  let root: Root | undefined
  let container: HTMLDivElement | undefined
  let applying = false

  const ensure = (): void => {
    if (container !== undefined) {
      if (container.isConnected) return
      root?.unmount()
      root = undefined
      container.remove()
      container = undefined
    }
    const column = conversationColumn()
    if (column === undefined) return
    container = document.createElement('div')
    container.dataset.dshSshxView = ''
    column.appendChild(container)
    root = createRoot(container)
    root.render(createElement(HostsPanel))
  }

  const waitObserver = new MutationObserver(() => { ensure() })
  waitObserver.observe(document.body, { childList: true, subtree: true })

  const applyActive = (): void => {
    if (controller.getSnapshot().panelOpen) {
      applying = true
      document.documentElement.removeAttribute('data-dsh-ssh-active')
      document.documentElement.removeAttribute('data-dsh-taskboard-active')
      document.documentElement.removeAttribute('data-dsh-vault-active')
      document.documentElement.removeAttribute('data-dsh-release-board-active')
      document.documentElement.setAttribute(ACTIVE, '')
      document.dispatchEvent(new CustomEvent(ACTIVATE_EVENT, { detail: 'taskboard' }))
      document.dispatchEvent(new CustomEvent(ACTIVATE_EVENT, { detail: 'ssh' }))
      document.dispatchEvent(new CustomEvent(ACTIVATE_EVENT, { detail: PANEL_NAME }))
      applying = false
    } else {
      document.documentElement.removeAttribute(ACTIVE)
    }
  }

  const onOtherActivate = (event: Event): void => {
    if (applying) return
    const detail = (event as CustomEvent).detail
    if (detail !== PANEL_NAME && controller.getSnapshot().panelOpen) controller.close()
  }

  const onClickSidebarRow = (event: MouseEvent): void => {
    if (!controller.getSnapshot().panelOpen) return
    const target = event.target as HTMLElement | null
    if (target === null) return
    if (target.closest('[data-dsh-sshx-entry]')) return
    if (target.closest('[class*="sessionRow"], [class*="projectRow"], [class*="newSession"], [data-dsh-ssh-entry], [data-dsh-taskboard-entry], [data-dsh-vault-entry], [data-dsh-release-board-entry]')) {
      controller.close()
    }
  }

  document.addEventListener('click', onClickSidebarRow, true)
  document.addEventListener(ACTIVATE_EVENT, onOtherActivate)
  const unsubscribe = controller.subscribe(applyActive)
  applyActive()
  ensure()

  return () => {
    document.removeEventListener('click', onClickSidebarRow, true)
    document.removeEventListener(ACTIVATE_EVENT, onOtherActivate)
    waitObserver.disconnect()
    unsubscribe()
    document.documentElement.removeAttribute(ACTIVE)
    root?.unmount()
    container?.remove()
  }
}
