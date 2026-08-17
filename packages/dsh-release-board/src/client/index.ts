import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import { mountSidebarEntry } from './sidebar-entry.ts'
import { mountView } from './view-mount.tsx'

export const name = 'dsh-release-board-client'
export const inject = ['sessions']

interface ClientSessionList {
  current?: string
  byId: Record<string, { cwd?: string } | undefined>
}

interface ClientSessions {
  list: { getSnapshot(): ClientSessionList }
}

export function apply(ctx: ClientContext): void {
  ctx.effect(() => {
    try {
      // Host dsh-tools and client runtime both merge Context.sessions; this
      // package typechecks both halves together, so read the client shape.
      const sessions = ctx.sessions as unknown as ClientSessions
      const getWorkspace = () => {
        const snap = sessions.list.getSnapshot()
        const id = snap.current
        return id ? snap.byId[id]?.cwd : undefined
      }
      const state = { open: false, listeners: new Set<() => void>() }
      const controller = {
        isOpen: () => state.open,
        toggle: () => { state.open = !state.open; state.listeners.forEach(fn => fn()) },
        close: () => { state.open = false; state.listeners.forEach(fn => fn()) },
        subscribe: (fn: () => void) => { state.listeners.add(fn); return () => { state.listeners.delete(fn) } },
      }
      const stopEntry = mountSidebarEntry(controller)
      const stopView = mountView(controller, getWorkspace)
      return () => { stopEntry(); stopView() }
    } catch (err) {
      console.warn('[dsh-release-board] mount failed', err)
      return () => {}
    }
  }, 'dsh-release-board: ui')
}
