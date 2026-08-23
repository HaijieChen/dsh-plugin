import { existsSync } from 'node:fs'
import {
  classifyPrompt,
  detectShellPrompt,
  matchHostTarget,
  nonEmptyLineCount,
  parseGateShellMenuPage,
  parseHostMenu,
  type GateShellMenuRow,
  type HostMenuRow,
} from './prompt.ts'
import { openPtySession } from './pty.ts'
import { normalizeIpv4 } from './resource-search.ts'
import { DEFAULT_INVENTORY_TTL_MS, expandHome, type ConfigStore } from './store.ts'
import { authorizedLoginUsername } from './target.ts'
import type { BastionAsset, InteractHost, SessionStatus } from './types.ts'

export type OwnerId = string

export interface AskAgent {
  id: OwnerId
}

export interface AskUser {
  sms(detail: string, signal?: AbortSignal, agent?: AskAgent): Promise<string>
}

export interface SessionIo {
  write(data: string): void
  readSince(offset: number): string
  close(): void
  onClose?(handler: () => void): void
}

export interface LiveSession {
  sessionId: string
  alias: string
  status: SessionStatus
  target?: string
  lastError?: string
}

export interface ConnectResult {
  ok: boolean
  sessionId?: string
  alias: string
  target?: string
  status: SessionStatus
  error?: string
  screen?: string
  inventoryComplete?: boolean
}

export interface InventoryRefreshResult {
  ok: boolean
  kind: 'reset-required' | 'inventory-refreshed' | 'refresh-failed'
  alias: string
  inventoryMutated: boolean
  resetPerformed: boolean
  session?: { sessionId: string; status: SessionStatus }
  inventory?: { revision: number; generation: number; committedAt: number }
  recovery: 'acknowledge-reset' | 'connect' | 'retry-refresh'
  errorCode?: 'alias-not-found' | 'alias-busy' | 'cancelled' | 'timed-out' | 'remote-closed' | 'connect-failed' | 'incomplete' | 'commit-rejected' | 'persistence-failed' | 'internal-error'
}

export interface ExecResult {
  ok: boolean
  timedOut: boolean
  stdout: string
  exitHint?: string
  error?: string
}

interface SessionRecord {
  sessionId: string
  ownerId: OwnerId
  alias: string
  hostIdentity: string
  status: SessionStatus
  target?: string
  targetName?: string
  targetIp?: string
  lastError?: string
  io: SessionIo
  lastUsed: number
  readOffset: number
  handshakeConsumed: number
  inventoryAssets?: BastionAsset[]
  inventoryComplete?: boolean
}

const HANDSHAKE_MS = 15_000
const DEFAULT_IDLE_MS = 30 * 60_000
const DEFAULT_SMS_TIMEOUT_MS = 180_000
const DEFAULT_EXEC_TIMEOUT_MS = 60_000
const DEFAULT_DISCOVERY_TIMEOUT_MS = 5 * 60_000
const DEFAULT_MAX_OUTPUT = 2 * 1024 * 1024
const DEFAULT_WAIT_SLICE_MS = 100
const DEFAULT_MENU_SETTLE_MS = 500
const RECENT_BYTES = 4 * 1024
const RECENT_LINES = 30
const MAX_SMS_ATTEMPTS = 3
const MAX_DISCOVERY_PAGES = 512
const MAX_DISCOVERY_BYTES = 4 * 1024 * 1024

export class SessionHub {
  private readonly store: ConfigStore
  private readonly ask: AskUser
  private readonly openIo: (
    host: InteractHost,
    options?: { signal?: AbortSignal; agent?: AskAgent; ask?: AskUser; kiAsked?: { value: boolean } },
  ) => Promise<SessionIo>
  private readonly now: () => number
  private readonly idleMs: number
  private readonly smsTimeoutMs: number
  private readonly execTimeoutMs: number
  private readonly discoveryTimeoutMs: number
  private readonly handshakeTimeoutMs: number
  private readonly maxOutputBytes: number
  private readonly waitSliceMs: number
  private readonly menuSettleMs: number
  private readonly inventoryTtlMs: number
  private readonly sessions = new Map<string, SessionRecord>()
  private readonly locks = new Set<string>()
  private nextId = 1
  private readonly sweeper: ReturnType<typeof setInterval>

  constructor(opts: {
    store: ConfigStore
    ask: AskUser
    openIo?: (host: InteractHost, options?: { signal?: AbortSignal; agent?: AskAgent; ask?: AskUser; kiAsked?: { value: boolean } }) => Promise<SessionIo>
    now?: () => number
    idleMs?: number
    smsTimeoutMs?: number
    execTimeoutMs?: number
    discoveryTimeoutMs?: number
    handshakeTimeoutMs?: number
    maxOutputBytes?: number
    waitSliceMs?: number
    menuSettleMs?: number
    inventoryTtlMs?: number
  }) {
    this.store = opts.store
    this.ask = opts.ask
    this.openIo = opts.openIo ?? ((host, options) => this.openDefaultIo(host, options))
    this.now = opts.now ?? Date.now
    this.idleMs = opts.idleMs ?? DEFAULT_IDLE_MS
    this.smsTimeoutMs = opts.smsTimeoutMs ?? DEFAULT_SMS_TIMEOUT_MS
    this.execTimeoutMs = opts.execTimeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS
    this.discoveryTimeoutMs = opts.discoveryTimeoutMs ?? DEFAULT_DISCOVERY_TIMEOUT_MS
    this.handshakeTimeoutMs = opts.handshakeTimeoutMs ?? HANDSHAKE_MS
    this.maxOutputBytes = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT
    this.waitSliceMs = opts.waitSliceMs ?? DEFAULT_WAIT_SLICE_MS
    this.menuSettleMs = opts.menuSettleMs ?? DEFAULT_MENU_SETTLE_MS
    this.inventoryTtlMs = opts.inventoryTtlMs ?? DEFAULT_INVENTORY_TTL_MS
    this.sweeper = setInterval(() => this.sweepIdle(), this.idleMs / 4)
    this.sweeper.unref?.()
  }

  async refreshInventory(
    ownerId: OwnerId,
    alias: string,
    options?: { reset?: boolean; signal?: AbortSignal; agent?: AskAgent; ask?: AskUser },
  ): Promise<InventoryRefreshResult> {
    const ready = this.findLive(ownerId, alias)
    if (ready?.status === 'ready' && options?.reset !== true) {
      return {
        ok: false,
        kind: 'reset-required',
        alias,
        inventoryMutated: false,
        resetPerformed: false,
        session: { sessionId: ready.sessionId, status: ready.status },
        recovery: 'acknowledge-reset',
      }
    }

    let token
    try {
      token = this.store.beginInventoryRefresh(alias)
    } catch {
      return {
        ok: false,
        kind: 'refresh-failed',
        alias,
        inventoryMutated: false,
        resetPerformed: false,
        recovery: 'retry-refresh',
        errorCode: 'persistence-failed',
      }
    }
    if (token === undefined) {
      return {
        ok: false,
        kind: 'refresh-failed',
        alias,
        inventoryMutated: false,
        resetPerformed: false,
        recovery: 'retry-refresh',
        errorCode: 'alias-not-found',
      }
    }

    const readySessionId = ready?.status === 'ready' ? ready.sessionId : undefined
    const connected = await this.connect(ownerId, alias, {
      discover: true,
      reset: options?.reset,
      signal: options?.signal,
      agent: options?.agent,
      ask: options?.ask,
    })
    const resetPerformed = readySessionId !== undefined
      && options?.reset === true
      && !this.sessions.has(readySessionId)
    const session = connected.sessionId === undefined ? undefined : this.sessions.get(connected.sessionId)
    const sessionInfo = session === undefined
      ? undefined
      : { sessionId: session.sessionId, status: session.status }
    if (session?.inventoryComplete !== true || session.inventoryAssets === undefined) {
      const errorCode = classifyRefreshFailure(connected, session !== undefined, options?.signal)
      if (session !== undefined) this.drop(session, 'inventory refresh failed')
      return {
        ok: false,
        kind: 'refresh-failed',
        alias,
        inventoryMutated: false,
        resetPerformed,
        recovery: 'retry-refresh',
        errorCode,
      }
    }

    try {
      const committed = this.store.commitInventory(token, session.inventoryAssets, { complete: true })
      if (!committed.ok) {
        this.drop(session, 'inventory refresh commit rejected')
        return {
          ok: false,
          kind: 'refresh-failed',
          alias,
          inventoryMutated: false,
          resetPerformed,
          recovery: 'retry-refresh',
          errorCode: 'commit-rejected',
        }
      }
      session.lastError = undefined
      session.inventoryAssets = undefined
      session.inventoryComplete = undefined
      return {
        ok: true,
        kind: 'inventory-refreshed',
        alias,
        inventoryMutated: true,
        resetPerformed,
        session: sessionInfo,
        inventory: {
          revision: committed.revision,
          generation: committed.generation,
          committedAt: committed.committedAt,
        },
        recovery: 'connect',
      }
    } catch {
      this.drop(session, 'inventory refresh persistence failed')
      return {
        ok: false,
        kind: 'refresh-failed',
        alias,
        inventoryMutated: false,
        resetPerformed,
        recovery: 'retry-refresh',
        errorCode: 'persistence-failed',
      }
    }
  }

  async connect(
    ownerId: OwnerId,
    alias: string,
    options?: { target?: string; reset?: boolean; discover?: boolean; signal?: AbortSignal; agent?: AskAgent; ask?: AskUser },
  ): Promise<ConnectResult> {
    const inventory = this.store.inventorySnapshot(alias, this.inventoryTtlMs)
    const host = inventory.host
    if (!host) return fail(alias, 'alias not found — use sshx_add')
    const lockKey = this.lockKey(ownerId, alias)

    if (!options?.reset) {
      const existing = this.findCurrentLive(ownerId, host)
      if (existing?.status === 'ready') {
        const requestedTarget = options?.target?.trim()
        if (
          requestedTarget !== undefined
          && requestedTarget !== ''
          && !sameResourceTarget(existing, requestedTarget)
        ) {
          return {
            ok: false,
            sessionId: existing.sessionId,
            alias,
            ...(existing.target === undefined ? {} : { target: existing.target }),
            status: 'ready',
            error: 'ready session target differs; call sshx_connect with reset=true',
          }
        }
        return toConnectResult(existing, true)
      }
    }

    if (this.locks.has(lockKey)) return fail(alias, 'alias is busy')

    if (host.keyPath !== undefined && host.keyPath !== '') {
      const keyPath = expandHome(host.keyPath)
      if (!existsSync(keyPath)) return fail(alias, `private key not found: ${keyPath}`)
    }

    if (options?.reset) this.close(ownerId, { alias })

    if (!options?.reset) {
      const existing = this.findCurrentLive(ownerId, host)
      if (existing) {
        this.locks.add(lockKey)
        try {
          return await this.handshake(existing, host, options)
        } catch (err) {
          return this.failLive(existing, errorMessage(err))
        } finally {
          this.locks.delete(lockKey)
        }
      }
    }

    this.locks.add(lockKey)
    const sessionId = `s${this.nextId++}`
    let session: SessionRecord | undefined
    try {
      const kiAsked = { value: false }
      const target = options?.discover === true ? undefined : options?.target
      const loginHost = {
        ...host,
        user: authorizedLoginUsername(host.user, target, host, inventory.status.freshness),
      }
      let io: SessionIo
      let directTarget = loginHost.user === host.user
        ? undefined
        : loginHost.user.slice(loginHost.user.lastIndexOf('@') + 1)
      try {
        io = await this.openIo(loginHost, { ...options, kiAsked })
      } catch (error) {
        const canFallback = loginHost.user !== host.user
          && !kiAsked.value
          && options?.signal?.aborted !== true
        if (!canFallback) throw error
        io = await this.openIo(host, { ...options, kiAsked })
        directTarget = undefined
      }
      const directAsset = directTarget === undefined
        ? undefined
        : host.assets?.find((asset) => asset.provenance === 'discovered' && normalizeIpv4(asset.ip ?? '') === directTarget)
      session = {
        sessionId,
        ownerId,
        alias,
        hostIdentity: connectionIdentity(host),
        status: 'connecting',
        ...(directTarget === undefined ? {} : { target: directTarget, targetIp: directTarget }),
        ...(directAsset === undefined ? {} : { targetName: directAsset.name.trim() }),
        io,
        lastUsed: this.now(),
        readOffset: 0,
        handshakeConsumed: 0,
      }
      this.sessions.set(sessionId, session)
      this.watchRemoteClose(session)
      const initial = io.readSince(0)
      const initialKind = classifyPrompt(initial)
      if (
        kiAsked.value
        && (initialKind === 'sms' || initialKind === 'sms-retry')
        && parseHostMenu(initial).length === 0
        && nonEmptyLineCount(initial) < 8
      ) {
        session.handshakeConsumed = initial.length
      }
      return await this.handshake(session, host, { ...options, postAuth: kiAsked.value })
    } catch (err) {
      const message = errorMessage(err)
      if (session) this.drop(session, message)
      return fail(alias, message, sessionId)
    } finally {
      this.locks.delete(lockKey)
    }
  }

  async exec(
    ownerId: OwnerId,
    ref: { alias?: string; sessionId?: string },
    command: string,
    timeoutMs?: number,
    signal?: AbortSignal,
  ): Promise<ExecResult> {
    const session = this.resolveOne(ownerId, ref)
    if (!session) {
      return { ok: false, timedOut: false, stdout: '', error: reconnectHint('session not found') }
    }
    if (session.status === 'closed') {
      return { ok: false, timedOut: false, stdout: '', error: reconnectHint('session is closed') }
    }
    if (session.status !== 'ready') {
      return { ok: false, timedOut: false, stdout: '', error: `session is ${session.status}` }
    }
    const lockKey = this.lockKey(ownerId, session.alias)
    if (this.locks.has(lockKey)) {
      return { ok: false, timedOut: false, stdout: '', error: 'alias is busy' }
    }

    this.locks.add(lockKey)
    session.lastUsed = this.now()
    const offset = session.io.readSince(0).length
    try {
      session.io.write(command.endsWith('\n') ? command : `${command}\n`)
      const deadline = Date.now() + (timeoutMs ?? this.execTimeoutMs)
      while (Date.now() < deadline) {
        if (signal?.aborted) throw abortError(signal)
        const delta = this.cap(session.io.readSince(offset))
        if (detectShellPrompt(delta)) {
          session.lastUsed = this.now()
          session.readOffset = offset + delta.length
          return { ok: true, timedOut: false, stdout: stripTrailingPrompt(delta) }
        }
        await sleep(this.waitSliceMs, signal)
      }
      const stdout = this.cap(session.io.readSince(offset))
      session.lastUsed = this.now()
      session.readOffset = offset + stdout.length
      return { ok: false, timedOut: true, stdout }
    } catch (err) {
      const stdout = this.cap(session.io.readSince(offset))
      session.lastUsed = this.now()
      session.readOffset = offset + stdout.length
      return { ok: false, timedOut: false, stdout, error: errorMessage(err) }
    } finally {
      this.locks.delete(lockKey)
    }
  }

  async send(
    ownerId: OwnerId,
    ref: { alias?: string; sessionId?: string },
    data: string,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; error?: string }> {
    const session = this.resolveOne(ownerId, ref)
    if (!session) return { ok: false, error: reconnectHint('session not found') }
    if (session.status === 'closed') return { ok: false, error: reconnectHint('session is closed') }
    session.io.write(data)
    session.lastUsed = this.now()
    try {
      if (isHandshakeStatus(session.status)) await this.advanceLive(session, signal)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: errorMessage(err) }
    }
  }

  async read(
    ownerId: OwnerId,
    ref: { alias?: string; sessionId?: string },
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; stdout: string; error?: string }> {
    const session = this.resolveOne(ownerId, ref)
    if (!session) return { ok: false, stdout: '', error: reconnectHint('session not found') }
    if (session.status === 'closed') return { ok: false, stdout: '', error: reconnectHint('session is closed') }
    const stdout = this.cap(session.io.readSince(session.readOffset))
    session.readOffset += stdout.length
    session.lastUsed = this.now()
    try {
      if (isHandshakeStatus(session.status)) await this.advanceLive(session, signal)
      return { ok: true, stdout }
    } catch (err) {
      return { ok: false, stdout, error: errorMessage(err) }
    }
  }

  list(ownerId: OwnerId): Array<LiveSession & { target?: string }> {
    const rows: Array<LiveSession & { target?: string }> = []
    for (const session of this.sessions.values()) {
      if (session.ownerId !== ownerId || session.status === 'closed') continue
      const row: LiveSession = {
        sessionId: session.sessionId,
        alias: session.alias,
        status: session.status,
      }
      if (session.target !== undefined) row.target = session.target
      if (session.lastError !== undefined) row.lastError = session.lastError
      rows.push(row)
    }
    return rows
  }

  close(ownerId: OwnerId, ref: { alias?: string; sessionId?: string }): { ok: boolean; closed: number } {
    const targets = this.resolveMany(ownerId, ref)
    for (const session of targets) this.drop(session)
    return { ok: true, closed: targets.length }
  }

  dispose(): void {
    clearInterval(this.sweeper)
    for (const session of [...this.sessions.values()]) this.drop(session)
  }

  private openDefaultIo(
    host: InteractHost,
    options?: { signal?: AbortSignal; agent?: AskAgent; ask?: AskUser; kiAsked?: { value: boolean } },
  ): Promise<SessionIo> {
    const ask = options?.ask ?? this.ask
    return openPtySession(host, {
      signal: options?.signal,
      smsTimeoutMs: this.smsTimeoutMs,
      onKeyboardInteractive: async (prompts, signal) => {
        if (options?.kiAsked) options.kiAsked.value = true
        const answers: string[] = []
        for (const prompt of prompts) {
          answers.push(await this.askSms(ask, prompt, signal ?? options?.signal, options?.agent))
        }
        return answers
      },
    })
  }

  private async handshake(
    session: SessionRecord,
    host: InteractHost,
    options?: { target?: string; reset?: boolean; discover?: boolean; signal?: AbortSignal; agent?: AskAgent; ask?: AskUser; postAuth?: boolean },
  ): Promise<ConnectResult> {
    const ask = options?.ask ?? this.ask
    let consumed = session.handshakeConsumed
    let smsAttempts = 0
    let menuSelected = false
    let gateShellNeedsActivation = false
    let nextTimeout = options?.postAuth === true ? this.execTimeoutMs : this.handshakeTimeoutMs

    while (true) {
      let kind: 'sms' | 'sms-retry' | 'menu' | 'shell'
      try {
        kind = await this.waitForPrompt(session, consumed, options?.signal, nextTimeout)
      } catch (err) {
        const screen = session.io.readSince(0)
        if (screen.trim() !== '') {
          session.status = 'awaiting-host'
          session.lastError = errorMessage(err)
          return {
            ok: false,
            sessionId: session.sessionId,
            alias: session.alias,
            status: 'awaiting-host',
            error: errorMessage(err),
            screen,
          }
        }
        return this.failLive(session, errorMessage(err))
      }
      nextTimeout = this.handshakeTimeoutMs
      const screen = session.io.readSince(0)
      const recent = recentWindow(session.io.readSince(consumed))

      if (kind === 'sms' || kind === 'sms-retry') {
        session.status = 'awaiting-sms'
        if (smsAttempts >= MAX_SMS_ATTEMPTS) {
          this.drop(session, 'SMS verification failed')
          return fail(session.alias, 'SMS verification failed', session.sessionId)
        }
        const code = await this.askSms(ask, recent, options?.signal, options?.agent)
        consumed = screen.length
        session.handshakeConsumed = consumed
        session.io.write(`${code}\n`)
        smsAttempts++
        nextTimeout = this.execTimeoutMs
        continue
      }

      if (kind === 'menu') {
        session.status = 'awaiting-host'
        if (menuSelected) {
          if (detectShellPrompt(recent)) {
            session.status = 'ready'
            session.lastUsed = this.now()
            session.readOffset = screen.length
            return toConnectResult(session, true)
          }
          consumed = screen.length
          session.handshakeConsumed = consumed
          if (gateShellNeedsActivation) {
            session.io.write('\r')
            gateShellNeedsActivation = false
          }
          nextTimeout = this.execTimeoutMs
          continue
        }
        const raw = options?.target
        const needle = raw && raw.trim() !== '' ? raw.trim() : undefined
        const settled = await this.settleMenu(session, consumed, needle, options?.signal)
        const menuScreen = settled.screen
        const menuEnd = consumed + menuScreen.length
        const rows = settled.rows
        const incompleteGateShellDiscovery = needle === undefined
          && isGateShellMenu(menuScreen)
          && !settled.inventoryComplete
        const menuAssets = rows.map((row) => {
          const asset = { name: row.name, index: row.index }
          return row.ip === undefined ? asset : { ...asset, ip: row.ip }
        })
        if (options?.discover === true) {
          session.inventoryComplete = settled.inventoryComplete
          session.inventoryAssets = settled.inventoryComplete ? menuAssets : undefined
        } else if (rows.length > 0 && !incompleteGateShellDiscovery) {
          this.store.saveAssets(session.alias, menuAssets)
        }
        let menuError: string | undefined
        if (rows.length === 0) menuError = 'host menu not parsed'
        else if (needle === undefined) menuError = 'target is required'
        else if (settled.hits.length === 0) menuError = `target not found: ${needle}`
        else if (settled.hits.length > 1) menuError = `target is ambiguous: ${needle}`
        if (menuError !== undefined) {
          // Skip unreadable output, but retain parsed menus so a corrected target can retry this PTY.
          session.handshakeConsumed = rows.length === 0 ? menuEnd : consumed
          session.lastError = menuError
          return {
            ok: false,
            sessionId: session.sessionId,
            alias: session.alias,
            status: 'awaiting-host',
            error: menuError,
            screen: menuScreen,
            inventoryComplete: settled.inventoryComplete,
          }
        }
        const hit = settled.hits[0]!
        const answer = hit.index
        session.target = hit.name
        session.targetName = hit.name.trim()
        session.targetIp = hit.ip === undefined ? undefined : normalizeIpv4(hit.ip)
        consumed = menuEnd
        session.handshakeConsumed = consumed
        if (isGateShellMenu(menuScreen) && /^\d+$/.test(answer)) {
          gateShellNeedsActivation = true
          const command = `:${Number.parseInt(answer, 10)}\r`
          for (const key of command) {
            session.io.write(key)
            await sleep(this.waitSliceMs, options?.signal)
          }
        } else {
          session.io.write(`${answer}\n`)
        }
        menuSelected = true
        nextTimeout = this.execTimeoutMs
        continue
      }

      session.status = 'ready'
      session.lastUsed = this.now()
      session.readOffset = screen.length
      return toConnectResult(session, true)
    }
  }

  private async settleMenu(
    session: SessionRecord,
    consumed: number,
    target?: string,
    signal?: AbortSignal,
  ): Promise<{ screen: string; rows: HostMenuRow[]; hits: HostMenuRow[]; inventoryComplete: boolean }> {
    const initialScreen = session.io.readSince(consumed)
    if (target === undefined && isGateShellMenu(initialScreen)) {
      return this.collectGateShellInventory(session, consumed, signal)
    }

    const deadline = Date.now() + this.execTimeoutMs
    let screen = initialScreen
    let rows = parseHostMenu(screen)
    let hits = target === undefined ? [] : matchHostTarget(rows, target)
    let lastLength = screen.length
    let stableSince = Date.now()
    while (Date.now() < deadline) {
      if (signal?.aborted) throw abortError(signal)
      if (hits.length === 1) return { screen, rows, hits, inventoryComplete: false }
      const now = Date.now()
      const next = session.io.readSince(consumed)
      if (next.length !== lastLength) {
        lastLength = next.length
        stableSince = now
        screen = next
        rows = parseHostMenu(screen)
        hits = target === undefined ? [] : matchHostTarget(rows, target)
      } else if (next.trim() !== '' && now - stableSince >= this.menuSettleMs) {
        return { screen, rows, hits, inventoryComplete: false }
      }
      await sleep(this.waitSliceMs, signal)
    }
    return { screen, rows, hits, inventoryComplete: false }
  }

  private async collectGateShellInventory(
    session: SessionRecord,
    consumed: number,
    signal?: AbortSignal,
  ): Promise<{ screen: string; rows: HostMenuRow[]; hits: HostMenuRow[]; inventoryComplete: boolean }> {
    const deadline = Date.now() + this.discoveryTimeoutMs
    const coverage = new Map<number, GateShellMenuRow>()
    let expectedTotal: number | undefined
    let expectedSort: string | undefined
    let screen = session.io.readSince(consumed)
    let readOffset = consumed + screen.length
    let screenBytes = Buffer.byteLength(screen)
    let hasOutput = screen.trim() !== ''
    let stableSince = Date.now()
    let processedLength = -1
    let pageStart = 0
    let pageWrites = 0
    let awaiting: { coverageSize: number; screenLength: number; challenge: boolean } | undefined

    const result = (inventoryComplete: boolean) => ({
      screen,
      rows: parseHostMenu(screen),
      hits: [] as HostMenuRow[],
      inventoryComplete,
    })
    if (screenBytes > MAX_DISCOVERY_BYTES) return result(false)

    while (Date.now() < deadline) {
      if (signal?.aborted) throw abortError(signal)
      const delta = session.io.readSince(readOffset)
      const now = Date.now()
      if (delta !== '') {
        screen += delta
        readOffset += delta.length
        screenBytes += Buffer.byteLength(delta)
        if (!hasOutput && delta.trim() !== '') hasOutput = true
        if (screenBytes > MAX_DISCOVERY_BYTES) return result(false)
        stableSince = now
      } else if (
        hasOutput
        && screen.length !== processedLength
        && now - stableSince >= this.menuSettleMs
      ) {
        processedLength = screen.length
        const page = parseGateShellMenuPage(screen.slice(pageStart), { framingKnown: pageStart > 0 })
        if (!page.recognized || page.status === undefined) return result(false)
        if (expectedTotal === undefined) {
          expectedTotal = page.status.total
          expectedSort = page.status.sort
        } else if (page.status.total !== expectedTotal || page.status.sort !== expectedSort) {
          return result(false)
        }

        for (const row of page.rows) {
          if (row.index > expectedTotal) return result(false)
          const previous = coverage.get(row.index)
          if (previous !== undefined && previous.fingerprint !== row.fingerprint) return result(false)
          coverage.set(row.index, row)
        }

        if (awaiting !== undefined) {
          if (screen.length <= awaiting.screenLength) return result(false)
          if (coverage.size === awaiting.coverageSize) {
            return result(awaiting.challenge && hasFullCoverage(coverage, expectedTotal))
          }
          if (awaiting.challenge) return result(false)
          awaiting = undefined
        }

        const complete = hasFullCoverage(coverage, expectedTotal)
        if (pageWrites >= MAX_DISCOVERY_PAGES) return result(false)
        awaiting = {
          coverageSize: coverage.size,
          screenLength: screen.length,
          challenge: complete,
        }
        pageStart = screen.length
        session.io.write('p')
        pageWrites++
      }
      await sleep(this.waitSliceMs, signal)
    }
    return result(false)
  }

  private async waitForPrompt(
    session: SessionRecord,
    consumed: number,
    signal?: AbortSignal,
    timeoutMs = this.handshakeTimeoutMs,
  ): Promise<'sms' | 'sms-retry' | 'menu' | 'shell'> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (signal?.aborted) throw abortError(signal)
      const kind = classifyPrompt(recentWindow(session.io.readSince(consumed)))
      if (kind === 'sms' || kind === 'sms-retry' || kind === 'menu' || kind === 'shell') return kind
      await sleep(this.waitSliceMs, signal)
    }
    const screen = recentWindow(session.io.readSince(consumed))
    throw new Error(screen === '' ? 'handshake timeout' : `handshake timeout\n${screen}`)
  }

  private async advanceLive(session: SessionRecord, signal?: AbortSignal): Promise<void> {
    const timeout = session.status === 'awaiting-host' ? this.execTimeoutMs : this.handshakeTimeoutMs
    try {
      const kind = await this.waitForPrompt(session, session.handshakeConsumed, signal, timeout)
      if (kind === 'shell') {
        session.status = 'ready'
        session.lastUsed = this.now()
        session.readOffset = session.io.readSince(0).length
      } else if (kind === 'menu') {
        session.status = 'awaiting-host'
      } else {
        session.status = 'awaiting-sms'
      }
    } catch (err) {
      if (signal?.aborted) throw err
      // keep the live handshake session for another send/read/connect
    }
  }

  private watchRemoteClose(session: SessionRecord): void {
    session.io.onClose?.(() => {
      if (session.status === 'closed') return
      this.drop(session, 'remote disconnect')
    })
  }

  private failLive(session: SessionRecord, message: string): ConnectResult {
    if (session.status === 'awaiting-host' || session.status === 'awaiting-sms') {
      session.lastError = message
      const result: ConnectResult = {
        ok: false,
        sessionId: session.sessionId,
        alias: session.alias,
        status: session.status,
        error: message,
        screen: session.io.readSince(0),
      }
      return result
    }
    this.drop(session, message)
    return fail(session.alias, message, session.sessionId)
  }

  private async askSms(
    ask: AskUser,
    detail: string,
    user?: AbortSignal,
    agent?: AskAgent,
  ): Promise<string> {
    const signal = this.smsSignal(user)
    try {
      return await ask.sms(detail, signal, agent)
    } catch (error) {
      if (isTimeoutSignal(signal)) throw new Error('SMS input timed out')
      throw error
    }
  }

  private smsSignal(user?: AbortSignal): AbortSignal {
    const timeout = AbortSignal.timeout(this.smsTimeoutMs)
    return user ? AbortSignal.any([user, timeout]) : timeout
  }

  private sweepIdle(): void {
    const now = this.now()
    for (const session of [...this.sessions.values()]) {
      if (this.locks.has(this.lockKey(session.ownerId, session.alias))) continue
      if (session.status === 'closed') continue
      if (now - session.lastUsed > this.idleMs) {
        this.drop(session, 'idle timeout')
      }
    }
  }

  private findLive(ownerId: OwnerId, alias: string): SessionRecord | undefined {
    for (const session of this.sessions.values()) {
      if (session.ownerId === ownerId && session.alias === alias && session.status !== 'closed') return session
    }
  }

  private findCurrentLive(ownerId: OwnerId, host: InteractHost): SessionRecord | undefined {
    const session = this.findLive(ownerId, host.alias)
    if (session === undefined) return undefined
    if (session.hostIdentity === connectionIdentity(host)) return session
    this.drop(session, 'bastion configuration changed')
    return undefined
  }

  private resolveOne(ownerId: OwnerId, ref: { alias?: string; sessionId?: string }): SessionRecord | undefined {
    if (ref.sessionId !== undefined) {
      const session = this.sessions.get(ref.sessionId)
      return session?.ownerId === ownerId ? session : undefined
    }
    if (ref.alias === undefined) return undefined
    const matches = [...this.sessions.values()].filter(
      (session) => session.ownerId === ownerId && session.alias === ref.alias,
    )
    const ready = matches.filter((session) => session.status === 'ready')
    if (ready.length === 1) return ready[0]
    if (matches.length === 1) return matches[0]
  }

  private resolveMany(ownerId: OwnerId, ref: { alias?: string; sessionId?: string }): SessionRecord[] {
    if (ref.sessionId !== undefined) {
      const session = this.sessions.get(ref.sessionId)
      return session?.ownerId === ownerId ? [session] : []
    }
    if (ref.alias !== undefined) {
      return [...this.sessions.values()].filter(
        (session) => session.ownerId === ownerId && session.alias === ref.alias,
      )
    }
    return [...this.sessions.values()].filter((session) => session.ownerId === ownerId)
  }

  private lockKey(ownerId: OwnerId, alias: string): string {
    return `${ownerId}\u0000${alias}`
  }

  private drop(session: SessionRecord, error?: string): void {
    session.status = 'closed'
    if (error !== undefined) session.lastError = error
    try {
      session.io.close()
    } catch {
      // ignore close errors
    }
    this.sessions.delete(session.sessionId)
  }

  private cap(text: string): string {
    return text.length > this.maxOutputBytes ? text.slice(0, this.maxOutputBytes) : text
  }
}

function toConnectResult(session: SessionRecord, ok: boolean): ConnectResult {
  const result: ConnectResult = {
    ok,
    sessionId: session.sessionId,
    alias: session.alias,
    status: session.status,
  }
  if (session.target !== undefined) result.target = session.target
  if (session.lastError !== undefined) result.error = session.lastError
  return result
}

function sameResourceTarget(session: SessionRecord, requestedTarget: string): boolean {
  const requested = requestedTarget.trim()
  const requestedIp = normalizeIpv4(requested)
  if (requestedIp !== undefined) return session.targetIp === requestedIp
  const requestedName = requested.toLowerCase()
  return session.targetName?.toLowerCase() === requestedName
    || (session.targetName === undefined && session.target?.trim().toLowerCase() === requestedName)
}

function connectionIdentity(host: InteractHost): string {
  return [host.incarnation ?? '', host.host, host.port, host.user].join('\u0000')
}

function isTimeoutSignal(signal: AbortSignal): boolean {
  if (!signal.aborted) return false
  const reason = signal.reason
  return reason instanceof Error
    ? reason.name === 'TimeoutError' || /timeout|timed out/i.test(reason.message)
    : /timeout|timed out/i.test(String(reason ?? ''))
}

function classifyRefreshFailure(
  connected: ConnectResult,
  sessionExists: boolean,
  signal?: AbortSignal,
): NonNullable<InventoryRefreshResult['errorCode']> {
  const error = connected.error?.toLowerCase() ?? ''
  if ((signal !== undefined && isTimeoutSignal(signal)) || /timeout|timed out/.test(error)) return 'timed-out'
  if (signal?.aborted === true || /abort|cancel|未提供验证码/.test(error)) return 'cancelled'
  if (/remote.*clos|clos.*remote/.test(error)) return 'remote-closed'
  if (!sessionExists) return 'connect-failed'
  return 'incomplete'
}

function isHandshakeStatus(status: SessionStatus): boolean {
  return status === 'connecting' || status === 'awaiting-sms' || status === 'awaiting-host'
}

function reconnectHint(prefix: string): string {
  return `${prefix} — reconnect with sshx_connect`
}

function fail(alias: string, error: string, sessionId?: string): ConnectResult {
  const result: ConnectResult = { ok: false, alias, status: 'closed', error }
  if (sessionId !== undefined) result.sessionId = sessionId
  return result
}

function hasFullCoverage(rows: Map<number, GateShellMenuRow>, total: number): boolean {
  return rows.size === total
}

function isGateShellMenu(screen: string): boolean {
  return /GateShell|Jump:\s*Use\s+":\{number\}/i.test(screen)
}

function recentWindow(text: string): string {
  const sliced = text.length > RECENT_BYTES ? text.slice(-RECENT_BYTES) : text
  const lines = sliced.split(/\r?\n/)
  if (lines.length <= RECENT_LINES) return sliced
  return lines.slice(-RECENT_LINES).join('\n')
}

function stripTrailingPrompt(delta: string): string {
  const lines = delta.split(/\r?\n/)
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop()
  if (lines.length > 0) lines.pop()
  return lines.join('\n')
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function abortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason
  return new Error(typeof signal.reason === 'string' ? signal.reason : 'aborted')
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal))
      return
    }
    if (!signal) {
      setTimeout(resolve, ms)
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError(signal))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}
