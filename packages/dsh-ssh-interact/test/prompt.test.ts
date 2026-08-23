import { describe, expect, it } from 'vitest'
import {
  classifyPrompt,
  detectShellPrompt,
  looksLikeSmsError,
  matchHostTarget,
  parseGateShellMenuPage,
  parseHostMenu,
} from '../src/prompt.ts'

describe('classifyPrompt', () => {
  it('classifies Chinese SMS prompt', () => {
    expect(classifyPrompt('请输入短信验证码:')).toBe('sms')
  })

  it('classifies English verification-code prompt', () => {
    expect(classifyPrompt('Verification code:')).toBe('sms')
  })

  it('classifies OTP and 动态口令 as SMS', () => {
    expect(classifyPrompt('OTP:')).toBe('sms')
    expect(classifyPrompt('Please input OTP')).toBe('sms')
    expect(classifyPrompt('请输入动态口令:')).toBe('sms')
  })

  it('classifies SMS retry ahead of SMS', () => {
    expect(classifyPrompt('验证码错误，请重新输入')).toBe('sms-retry')
  })

  it('classifies host menu with rows and selector', () => {
    expect(classifyPrompt('[1] test-enapi  115.227.41.21\n请选择主机:')).toBe('menu')
  })

  it('prefers a host menu over leftover OTP text', () => {
    expect(classifyPrompt('OTP: ****\n[1] test-enapi  115.227.41.21\nPlease select the host:')).toBe('menu')
  })

  it('treats a tall leftover-OTP screen as a menu', () => {
    const lines = ['OTP: accepted', ...Array.from({ length: 10 }, (_, i) => `host item ${i}`)]
    expect(classifyPrompt(lines.join('\n'))).toBe('menu')
  })

  it('classifies Please choose / 请输入序号 as menu', () => {
    expect(classifyPrompt('Please choose a host:\n1) web 10.0.0.2')).toBe('menu')
    expect(classifyPrompt('请输入序号:')).toBe('menu')
  })

  it('classifies a shell prompt', () => {
    expect(classifyPrompt('me@host:~$ ')).toBe('shell')
  })
})

describe('parseHostMenu', () => {
  it('parses bracketed index, name, and IPv4', () => {
    expect(parseHostMenu('[1] test-enapi  115.227.41.21\n[2] other  10.0.0.2')).toEqual([
      { index: '1', name: 'test-enapi', ip: '115.227.41.21' },
      { index: '2', name: 'other', ip: '10.0.0.2' },
    ])
  })

  it('parses parenthesis and dotted menu lines', () => {
    expect(parseHostMenu('1) hostname 192.168.0.1\n1. hostname')).toEqual([
      { index: '1', name: 'hostname', ip: '192.168.0.1' },
      { index: '1', name: 'hostname' },
    ])
  })

  it('parses spaced brackets and parenthesized IPs', () => {
    expect(parseHostMenu('[  1] app-test32.1  (10.20.32.1)')).toEqual([
      { index: '1', name: 'app-test32.1', ip: '10.20.32.1' },
    ])
  })

  it('parses Alibaba colon rows and deduplicates resource accounts by IP', () => {
    const menu = [
      '  024: launch-advisor-20250731-app-test32.1  10.20.32.1:22  ssh  root  3DM游戏测试',
      '  025: launch-advisor-20250731-app-test32.1  10.20.32.1:22  ssh  sdm   3DM游戏测试',
    ].join('\n')

    expect(parseHostMenu(menu)).toEqual([
      { index: '024', name: 'launch-advisor-20250731-app-test32.1', ip: '10.20.32.1' },
    ])
  })

  it('parses Alibaba rows separated by terminal cursor movement', () => {
    const screen = [
      'help text without a newline',
      '\u001b[1B\u001b[1024D\u001b[K  024: launch-advisor-20250731-app-test32.1  10.20.32.1:22  ssh  root',
      '\u001b[1B\u001b[1024D\u001b[K  025: launch-advisor-20250731-app-test32.1  10.20.32.1:22  ssh  sdm',
    ].join('')

    expect(parseHostMenu(screen)).toEqual([
      { index: '024', name: 'launch-advisor-20250731-app-test32.1', ip: '10.20.32.1' },
    ])
    expect(classifyPrompt(screen)).toBe('menu')
  })

  it('ignores log-level and path-like numbered lines', () => {
    expect(parseHostMenu('235. Security\n1. Critical\n103. Important\n2651332. /usr/lib/jvm/java')).toEqual([])
  })
})

describe('parseGateShellMenuPage', () => {
  it('parses bounded progress and complete row fingerprints', () => {
    const screen = [
      'GateShell',
      'Jump: Use ":{number}<Enter>" to jump to line {number}.',
      '  024: launch-app-test32.1  10.20.32.1:22  ssh  root  games  app-test32.1',
      '  025: launch-app-test32.1  10.20.32.1:22  ssh  sdm   games  app-test32.1',
      '26/41, name-asc',
    ].join('\n')

    expect(parseGateShellMenuPage(screen)).toEqual({
      recognized: true,
      status: { selected: 26, total: 41, sort: 'name-asc' },
      rows: [
        expect.objectContaining({ index: 24, menuIndex: '024', name: 'launch-app-test32.1', ip: '10.20.32.1' }),
        expect.objectContaining({ index: 25, menuIndex: '025', name: 'launch-app-test32.1', ip: '10.20.32.1' }),
      ],
    })
    const rows = parseGateShellMenuPage(screen).rows
    expect(rows[0]?.fingerprint).not.toBe(rows[1]?.fingerprint)
  })

  it('strips terminal string and control sequences from resource names', () => {
    const parsed = parseGateShellMenuPage([
      'GateShell',
      '  001: \u001b]0;title\u0007ap\u0007\u0085p 10.0.0.1:22 ssh root',
      '1/1, name-asc',
    ].join('\n'))

    expect(parsed).toMatchObject({
      recognized: true,
      rows: [expect.objectContaining({ name: 'app' })],
    })
  })

  it('parses only the current viewport after an ANSI clear-screen redraw', () => {
    const screen = [
      'GateShell\n  001: first  10.0.0.1:22  ssh  root\n2/3, name-asc',
      '\u001b[H\u001b[J',
      '  002: second  10.0.0.2:22  ssh  root',
      '  003: third   10.0.0.3:22  ssh  root',
      '2/3, name-asc',
    ].join('\n')

    expect(parseGateShellMenuPage(screen).rows.map((row) => row.index)).toEqual([2, 3])
  })

  it('parses an incremental page after GateShell framing was already established', () => {
    const page = [
      '\u001b[H\u001b[J',
      '  003: third 10.0.0.3:22 ssh root',
      '3/3, name-asc',
    ].join('\n')

    expect(parseGateShellMenuPage(page, { framingKnown: true })).toEqual({
      recognized: true,
      status: { selected: 3, total: 3, sort: 'name-asc' },
      rows: [expect.objectContaining({ index: 3, name: 'third', ip: '10.0.0.3' })],
    })
  })

  it('rejects non-canonical, over-limit, or polluted progress', () => {
    expect(parseGateShellMenuPage('GateShell\n  001: host 10.0.0.1:22 ssh root\n01/41, name-asc').recognized).toBe(false)
    expect(parseGateShellMenuPage('GateShell\n  001: host 10.0.0.1:22 ssh root\n1/10001, name-asc').recognized).toBe(false)
    expect(parseGateShellMenuPage([
      'GateShell',
      '  001: host 10.0.0.1:22 ssh root',
      '  10001: hidden 10.0.0.2:22 ssh root',
      '  002: malformed-without-ip',
      '1/1, name-asc',
    ].join('\n'))).toEqual(expect.objectContaining({ recognized: false }))
    expect(parseGateShellMenuPage([
      'GateShell',
      '  001: host 10.0.0.1:22 ssh root',
      '  002: malformed-without-ip',
      '1/1, name-asc',
    ].join('\n'))).toEqual(expect.objectContaining({ recognized: false }))
  })
})

describe('matchHostTarget', () => {
  const rows = parseHostMenu('[1] test-enapi  115.227.41.21\n[2] other  10.0.0.2')

  it('matches a unique IP', () => {
    expect(matchHostTarget(rows, '115.227.41.21')).toEqual([
      { index: '1', name: 'test-enapi', ip: '115.227.41.21' },
    ])
  })

  it('rejects unique name and IP substrings as connect targets', () => {
    expect(matchHostTarget(rows, 'test')).toEqual([])
    expect(matchHostTarget(rows, '115.227')).toEqual([])
  })

  it('keeps only the best tier when an exact name also has prefix matches', () => {
    const exactAndPrefix = parseHostMenu('[1] app 10.0.0.1\n[2] app-test 10.0.0.2')
    expect(matchHostTarget(exactAndPrefix, 'app')).toEqual([
      { index: '1', name: 'app', ip: '10.0.0.1' },
    ])
  })

  it('preserves same-name IP-less rows while deduplicating redraws', () => {
    const repeated = parseHostMenu('[1] app\n[2] app\n[1] app')
    expect(repeated).toEqual([
      { index: '1', name: 'app' },
      { index: '2', name: 'app' },
    ])
    expect(matchHostTarget(repeated, 'app')).toHaveLength(2)
  })

  it('does not treat bare digits as an auto target', () => {
    expect(matchHostTarget(rows, '1')).toEqual([])
  })

  it('returns empty when nothing matches', () => {
    expect(matchHostTarget(rows, 'nope')).toEqual([])
  })
})

describe('detectShellPrompt', () => {
  it('detects a hash shell prompt', () => {
    expect(detectShellPrompt('root@web:~# ')).toBe(true)
  })

  it('does not treat a host selector as a shell prompt', () => {
    expect(detectShellPrompt('请选择主机:')).toBe(false)
  })
})

describe('looksLikeSmsError', () => {
  it('detects a Chinese SMS error', () => {
    expect(looksLikeSmsError('验证码错误')).toBe(true)
  })
})
