export interface HostMenuRow {
  index: string
  name: string
  ip?: string
}

export type PromptKind = 'sms' | 'sms-retry' | 'menu' | 'shell' | 'unknown'

const SMS_RE = /验证码|verification code|\bsms\b|\botp\b|动态口令|短信口令|passcode|mfa/i
const SMS_ERROR_RE = /验证码错误|incorrect code|invalid code|验证失败|otp\s*(error|incorrect|invalid)|口令错误/i
const MENU_HINT_RE = /请选择|select host|主机列表|input the (host )?number|资产列表|主机编号|please (select|choose)|choose a host|请输入序号|请输入编号/i
const ANSI_RE = /\x1b\[[0-9;]*[A-Za-z]/g
const ANSI_ROW_RE = /\x1b\[[0-9;]*(?:B|H|f)/g
const SHELL_RE = /(?:^|\n)[^\n]*[$#>] ?$/
const MENU_LINE_RE = /^\s*\[?\s*(\d+)\s*\]?[.):、]?\s+(\S+)(?:\s+\(?(\d{1,3}(?:\.\d{1,3}){3})\)?)?/
const DIGITS_RE = /^\d+$/

export function looksLikeSmsError(text: string): boolean {
  return SMS_ERROR_RE.test(text)
}

function isPlausibleHostName(name: string): boolean {
  if (name.includes('/')) return false
  if (/^[A-Z][a-z]+$/.test(name)) return false
  return true
}

function normalizeTerminalText(text: string): string {
  return text.replace(ANSI_ROW_RE, '\n').replace(ANSI_RE, '')
}

export function parseHostMenu(text: string): HostMenuRow[] {
  const rows: HostMenuRow[] = []
  const seen = new Set<string>()
  for (const line of normalizeTerminalText(text).split(/\r?\n/)) {
    const match = MENU_LINE_RE.exec(line)
    if (!match) continue
    const name = match[2]!
    if (!isPlausibleHostName(name)) continue
    const ip = match[3]
    const key = ip === undefined ? `name:${name.toLowerCase()}` : `ip:${ip}`
    if (seen.has(key)) continue
    seen.add(key)
    const row: HostMenuRow = { index: match[1]!, name }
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
  const needle = target.trim().toLowerCase()
  if (DIGITS_RE.test(needle)) return []
  return rows.filter((row) => {
    if (row.name.toLowerCase().includes(needle)) return true
    return row.ip !== undefined && row.ip.toLowerCase().includes(needle)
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
