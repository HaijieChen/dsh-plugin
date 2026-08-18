import { describe, expect, it } from 'vitest'
import {
  classifyPrompt,
  detectShellPrompt,
  looksLikeSmsError,
  matchHostTarget,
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

  it('ignores log-level and path-like numbered lines', () => {
    expect(parseHostMenu('235. Security\n1. Critical\n103. Important\n2651332. /usr/lib/jvm/java')).toEqual([])
  })
})

describe('matchHostTarget', () => {
  const rows = parseHostMenu('[1] test-enapi  115.227.41.21\n[2] other  10.0.0.2')

  it('matches a unique IP', () => {
    expect(matchHostTarget(rows, '115.227.41.21')).toEqual([
      { index: '1', name: 'test-enapi', ip: '115.227.41.21' },
    ])
  })

  it('matches a unique name substring', () => {
    expect(matchHostTarget(rows, 'test')).toEqual([
      { index: '1', name: 'test-enapi', ip: '115.227.41.21' },
    ])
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
