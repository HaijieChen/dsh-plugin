import type { PanelController } from './controller.ts'
import { ensureCss } from './styles.ts'

const ICON = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.5"/><circle cx="6" cy="7" r="1"/><circle cx="10" cy="7" r="1"/><path d="M5 10.5h6"/></svg>'

function sidebarRoot(): HTMLElement | undefined {
  const column = document.querySelector<HTMLElement>('[data-pane="sidebar"], [class*="sidebarCol"]')
  if (column === null) return undefined
  const logoOwner = column.querySelector<HTMLElement>('[class*="logoRow"]')?.parentElement
  return logoOwner ?? (column.firstElementChild as HTMLElement | undefined)
}

function newSessionButton(root: HTMLElement): HTMLButtonElement | undefined {
  const nested = root.querySelector<HTMLButtonElement>('button[class*="newSession"]')
  if (nested !== null) return nested
  for (const child of root.children) {
    if (child.tagName === 'BUTTON') return child as HTMLButtonElement
  }
  return undefined
}

function placeEntry(root: HTMLElement, entry: HTMLButtonElement): boolean {
  const ssh = root.querySelector<HTMLElement>('[data-dsh-ssh-entry]')
  if (ssh !== null && ssh.parentElement === root) {
    if (entry.previousElementSibling === ssh && entry.parentElement === root) return true
    root.insertBefore(entry, ssh.nextElementSibling)
    return true
  }
  const button = newSessionButton(root)
  if (button === undefined) return false
  const row = button.closest('[class*="logoRow"]')
  const base = (row !== null && row.parentElement === root) ? row : button
  const family = Array.from(root.children).filter(
    (el): el is HTMLElement => el instanceof HTMLElement && el.matches('[data-dsh-taskboard-entry], [data-dsh-ssh-entry], [data-dsh-sshx-entry]'),
  )
  const last = family[family.length - 1]
  const anchor = last !== undefined ? last.nextElementSibling : base.nextElementSibling
  if (entry.parentElement !== root || entry.nextElementSibling !== anchor) {
    root.insertBefore(entry, anchor)
  }
  return true
}

export function mountSidebarEntry(controller: PanelController): () => void {
  ensureCss()
  const entry = document.createElement('button')
  entry.type = 'button'
  entry.dataset.dshSshxEntry = ''
  entry.className = 'sx_entry'
  entry.setAttribute('aria-label', '堡垒机')
  entry.setAttribute('title', '配置两阶段交互 SSH 堡垒机')
  entry.innerHTML = `<span class="sx_entryIcon">${ICON}</span><span>堡垒机</span>`
  entry.addEventListener('click', () => { controller.toggle() })

  let root: HTMLElement | undefined
  let placed = false

  const tryPlace = (): void => {
    if (root !== undefined && !root.isConnected) {
      rootObserver.disconnect()
      root = undefined
      placed = false
    }
    if (placed && document.body.contains(entry)) return
    if (placed) {
      rootObserver.disconnect()
      root = undefined
      placed = false
    }
    root ??= sidebarRoot()
    if (root === undefined) return
    placed = placeEntry(root, entry)
    if (placed) rootObserver.observe(root, { childList: true, subtree: true })
  }

  const waitObserver = new MutationObserver(() => { tryPlace() })
  waitObserver.observe(document.body, { childList: true, subtree: true })

  const rootObserver = new MutationObserver(() => {
    if (root === undefined || !root.isConnected) {
      placed = false
      tryPlace()
      return
    }
    if (!root.contains(entry)) placed = placeEntry(root, entry)
    else if (root.querySelector('[data-dsh-ssh-entry]') !== null) placeEntry(root, entry)
  })

  const syncActive = (): void => {
    if (controller.getSnapshot().panelOpen) entry.dataset.active = 'true'
    else delete entry.dataset.active
  }
  const unsubscribe = controller.subscribe(syncActive)
  syncActive()
  tryPlace()

  return () => {
    waitObserver.disconnect()
    rootObserver.disconnect()
    unsubscribe()
    entry.remove()
  }
}
