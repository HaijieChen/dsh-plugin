import { isValidResourceQuery, normalizeIpv4 } from './resource-search.ts'

export interface HostMenuRow {
  index: string
  name: string
  ip?: string
}

export interface GateShellMenuStatus {
  selected: number
  total: number
  sort: string
}

export interface GateShellMenuRow {
  index: number
  menuIndex: string
  name: string
  ip: string
  fingerprint: string
}

export interface GateShellMenuPage {
  recognized: boolean
  status?: GateShellMenuStatus
  rows: GateShellMenuRow[]
}

export const MAX_DISCOVERY_ROWS = 10_000

export type PromptKind = 'sms' | 'sms-retry' | 'menu' | 'shell' | 'unknown'

const SMS_RE = /验证码|verification code|\bsms\b|\botp\b|动态口令|短信口令|passcode|mfa/i
const SMS_ERROR_RE = /验证码错误|incorrect code|invalid code|验证失败|otp\s*(error|incorrect|invalid)|口令错误/i
const MENU_HINT_RE = /请选择|select host|主机列表|input the (host )?number|资产列表|主机编号|please (select|choose)|choose a host|请输入序号|请输入编号/i
const ANSI_RE = /\x1b\[[0-9;]*[A-Za-z]/g
const ANSI_ROW_RE = /\x1b\[[0-9;]*(?:B|H|f)/g
const TERMINAL_STRING_RE = /\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|[PX^_][\s\S]*?\x1b\\)/g
const UNSAFE_CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g
const SHELL_RE = /(?:^|\n)[^\n]*[$#>] ?$/
const MENU_LINE_RE = /^\s*\[?\s*(\d+)\s*\]?[.):、]?\s+(\S+)(?:\s+\(?(\d{1,3}(?:\.\d{1,3}){3})\)?)?/
const GATESHELL_ROW_RE = /^\s*(\d+)\s*:\s+(\S+)\s+(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:\s+.*)?$/
const GATESHELL_ROW_PREFIX_RE = /^\s*\d+\s*:/
const GATESHELL_STATUS_RE = /(?:^|\n)([1-9]\d*)\/([1-9]\d*),\s*([a-z]+-(?:asc|desc))(?=\s|$)/i
const CLEAR_SCREEN_RE = /\x1b\[[0-9;]*J/g

export function looksLikeSmsError(text: string): boolean {
  return SMS_ERROR_RE.test(text)
}

function isPlausibleHostName(name: string): boolean {
  if (name.includes('/')) return false
  if (/^[A-Z][a-z]+$/.test(name)) return false
  return true
}

function normalizeTerminalText(text: string): string {
  return text
    .replace(TERMINAL_STRING_RE, '')
    .replace(ANSI_ROW_RE, '\n')
    .replace(ANSI_RE, '')
    .replace(UNSAFE_CONTROL_RE, '')
}

function latestTerminalFrame(text: string): string {
  let offset = 0
  for (const match of text.matchAll(CLEAR_SCREEN_RE)) {
    offset = (match.index ?? 0) + match[0].length
  }
  return normalizeTerminalText(text.slice(offset))
}

export function parseGateShellMenuPage(
  text: string,
  options: { framingKnown?: boolean } = {},
): GateShellMenuPage {
  const frame = latestTerminalFrame(text)
  const rows: GateShellMenuRow[] = []
  let invalidRow = false
  for (const line of frame.split(/\r?\n/)) {
    const match = GATESHELL_ROW_RE.exec(line)
    if (!match) {
      if (GATESHELL_ROW_PREFIX_RE.test(line)) invalidRow = true
      continue
    }
    const menuIndex = match[1]!
    const index = Number(menuIndex)
    if (!Number.isSafeInteger(index) || index <= 0 || index > MAX_DISCOVERY_ROWS) {
      invalidRow = true
      continue
    }
    rows.push({
      index,
      menuIndex,
      name: match[2]!,
      ip: match[3]!,
      fingerprint: line.trim().replace(/\s+/g, ' '),
    })
  }

  const statusMatch = GATESHELL_STATUS_RE.exec(frame)
  if (!statusMatch || invalidRow) return { recognized: false, rows }
  const selected = Number(statusMatch[1])
  const total = Number(statusMatch[2])
  const sort = statusMatch[3]!.toLowerCase()
  if (
    !Number.isSafeInteger(selected)
    || !Number.isSafeInteger(total)
    || selected > total
    || total > MAX_DISCOVERY_ROWS
  ) return { recognized: false, rows }
  const framing = options.framingKnown === true
    || /GateShell|Jump:\s*Use\s+":\{number\}/i.test(normalizeTerminalText(text))
  if (!framing || rows.length === 0 || detectShellPrompt(frame)) return { recognized: false, rows }
  return { recognized: true, status: { selected, total, sort }, rows }
}

export function parseHostMenu(text: string): HostMenuRow[] {
  const rows: HostMenuRow[] = []
  const seen = new Set<string>()
  for (const line of normalizeTerminalText(text).split(/\r?\n/)) {
    const match = MENU_LINE_RE.exec(line)
    if (!match) continue
    const index = match[1]!
    const name = match[2]!
    if (!isPlausibleHostName(name)) continue
    const ip = match[3]
    const key = ip === undefined ? `row:${index}:${name.toLowerCase()}` : `ip:${ip}`
    if (seen.has(key)) continue
    seen.add(key)
    const row: HostMenuRow = { index, name }
    if (ip !== undefined) row.ip = ip
    rows.push(row)
  }
  return rows
}

export function nonEmptyLineCount(text: string): number {
  let count = 0
  for (const line of normalizeTerminalText(text).split(/\r?\n/)) {
    if (line.trim() !== '') count++
  }
  return count
}

export function matchHostTarget(rows: HostMenuRow[], target: string): HostMenuRow[] {
  const needle = target.trim()
  if (!isValidResourceQuery(needle)) return []
  const ip = normalizeIpv4(needle)
  return rows.filter((row) => {
    if (ip !== undefined) return row.ip !== undefined && normalizeIpv4(row.ip) === ip
    return row.name.trim().toLowerCase() === needle.toLowerCase()
  })
}

export function detectShellPrompt(text: string): boolean {
  const stripped = normalizeTerminalText(text)
  let last = ''
  for (const line of stripped.split(/\r?\n/)) {
    if (line.trim() !== '') last = line
  }
  return SHELL_RE.test(last)
}

export function classifyPrompt(text: string): PromptKind {
  if (looksLikeSmsError(text)) return 'sms-retry'
  if (parseHostMenu(text).length >= 1) return 'menu'
  const fat = nonEmptyLineCount(text) >= 8
  // A short OTP banner is SMS. A tall post-login screen is the host menu,
  // even if leftover "OTP" text is still in the buffer.
  if (SMS_RE.test(text) && !fat) return 'sms'
  if (MENU_HINT_RE.test(text) || fat) return 'menu'
  if (detectShellPrompt(text)) return 'shell'
  return 'unknown'
}
