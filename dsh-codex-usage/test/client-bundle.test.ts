import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

interface ModuleRegistration {
  id: string
  factory: (require: (id: string) => unknown) => unknown
}

describe('client bundle protocol', () => {
  it('registers dsh-codex-usage with the DSH module loader', () => {
    const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
    expect(source).toContain('window.__ModuleLoader__.load')

    let registration: ModuleRegistration | undefined
    runInNewContext(source, {
      window: {
        __ModuleLoader__: {
          load(value: ModuleRegistration) {
            registration = value
          },
        },
      },
    })

    expect(registration?.id).toBe('dsh-codex-usage')
    expect(registration?.factory).toBeTypeOf('function')
  })
})
