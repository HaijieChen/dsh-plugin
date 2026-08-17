import { createRoot, type Root } from 'react-dom/client'
import { App } from './App.tsx'
import type { PanelController } from './sidebar-entry.ts'
import { ensureCss } from './styles.ts'

export const VIEW_SELECTOR = '[data-dsh-release-board-view]'

const CONVERSATION_COLUMN_SELECTOR = '[data-pane="conversation"], [class*="centerCol"]'
const ACTIVE_ATTR = 'data-dsh-release-board-active'
const TASKBOARD_ACTIVE = 'data-dsh-taskboard-active'
const SSH_ACTIVE = 'data-dsh-ssh-active'
const ACTIVATE_EVENT = 'dsh-panel-activate'
const PANEL_NAME = 'release-board'
const SIDEBAR_ROW_SELECTOR = '[class*="sessionRow"], [class*="projectRow"], [class*="searchResultRow"], [class*="searchResultWorkspace"], [class*="newSession"]'
const ENTRY_OWN = '[data-dsh-release-board-entry]'

function conversationColumn(): HTMLElement | undefined {
  return document.querySelector<HTMLElement>(CONVERSATION_COLUMN_SELECTOR) ?? undefined
}

export function mountView(controller: PanelController, getWorkspace: () => string | undefined): () => void {
  ensureCss()
  let root: Root | undefined
  let container: HTMLDivElement | undefined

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
    container.dataset.dshReleaseBoardView = ''
    column.appendChild(container)
    root = createRoot(container)
    root.render(<App controller={controller} getWorkspace={getWorkspace} />)
  }

  const waitObserver = new MutationObserver(() => { ensure() })
  waitObserver.observe(document.body, { childList: true, subtree: true })

  const applyActive = (): void => {
    if (controller.isOpen()) {
      document.documentElement.removeAttribute(TASKBOARD_ACTIVE)
      document.documentElement.removeAttribute(SSH_ACTIVE)
      document.documentElement.setAttribute(ACTIVE_ATTR, '')
      document.dispatchEvent(new CustomEvent(ACTIVATE_EVENT, { detail: PANEL_NAME }))
    } else {
      document.documentElement.removeAttribute(ACTIVE_ATTR)
    }
  }

  const onOtherActivate = (event: Event): void => {
    const detail = (event as CustomEvent).detail
    if ((detail === 'taskboard' || detail === 'ssh') && controller.isOpen()) {
      controller.close()
    }
  }

  const onClickSidebarRow = (event: MouseEvent): void => {
    if (!controller.isOpen()) return
    const target = event.target as HTMLElement | null
    if (target === null) return
    if (target.closest(ENTRY_OWN) !== null) return
    if (target.closest(SIDEBAR_ROW_SELECTOR) !== null) controller.close()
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
    document.documentElement.removeAttribute(ACTIVE_ATTR)
    root?.unmount()
    root = undefined
    container?.remove()
    container = undefined
  }
}
