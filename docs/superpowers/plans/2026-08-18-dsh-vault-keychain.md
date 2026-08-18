# DSH Vault Self-Managed Keychain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `dsh-vault` store passwords in the macOS login keychain via `/usr/bin/security`, with no `ctx.credentials` / keyringseam dependency.

**Architecture:** Add `KeychainStore` that implements the existing `CredentialPort`. Wire it in `src/index.ts` instead of `credentialRef`. Keep `VaultSecrets` and in-memory test ports. Drop env-shadow retry on create.

**Tech Stack:** TypeScript, vitest, `node:child_process` `execFile`, existing `dsh-vault` package at `/Users/chenhaijie/workspace/dsh-plugin/dsh-vault`.

## Global Constraints

- Work only in `/Users/chenhaijie/workspace/dsh-plugin/dsh-vault` (nested git).
- Host must not `inject` `credentials` and must not import `@deepseek-ai/dsh-credentials`.
- Keychain service is exactly `dsh-vault`; account is exactly the existing `DSH_VAULT_<ID>` ref.
- Index file still never contains a password.
- Tests must mock `execFile`; do not hit a real keychain.
- Non-darwin: every secret op fails with message `密码箱需要 macOS Keychain`.
- Missing item: `security` exit 44.
- Cancel / lock: `/cancel|User canceled|-128|timed out|auth/i` → `cancelled`.
- Do not migrate old keyringseam/yaml values.
- Do not uninstall keyringseam.
- Do not add Touch ID / broker.
- Copy remains Chinese where user-facing.

---

## File map

- Create: `dsh-vault/src/keychain.ts`, `dsh-vault/test/keychain.test.ts`
- Modify: `dsh-vault/src/index.ts`, `dsh-vault/src/service.ts`, `dsh-vault/src/secrets.ts` (optional map cleanup), `dsh-vault/package.json`, `dsh-vault/README.md`, `dsh-vault/README.zh.md`
- Modify tests only if they require create-time `shadowed`: `dsh-vault/test/http.test.ts`, `dsh-vault/test/service.test.ts`

### Task 1: KeychainStore

**Files:**
- Create: `dsh-vault/src/keychain.ts`
- Test: `dsh-vault/test/keychain.test.ts`

**Interfaces:**
- Consumes: `CredentialPort` from `src/secrets.ts`
- Produces:

```ts
export const KEYCHAIN_SERVICE = 'dsh-vault'
export const SECURITY_BIN = '/usr/bin/security'
export const KEYCHAIN_REQUIRED = '密码箱需要 macOS Keychain'

export type ExecFileFn = (
  file: string,
  args: readonly string[],
) => Promise<{ stdout: string; stderr: string; code: number }>

export class KeychainStore implements CredentialPort {
  constructor(options?: { exec?: ExecFileFn; platform?: string })
  resolve(ref: string): Promise<{ value: string; source: 'macos-keychain' } | undefined>
  describe(ref: string): Promise<{ configured: boolean; source?: 'macos-keychain'; writable: true }>
  set(ref: string, value: string): Promise<void>
  unset(ref: string): Promise<void>
}
```

`unset` on the port stays `Promise<void>` (same as `CredentialPort`). Missing delete is a no-op at the port; `VaultSecrets.unset` still uses `describe` then `unset`.

Default `exec` uses `execFile` + callback, never throws on non-zero: resolve `{ stdout, stderr, code }`. Default `platform` is `process.platform`.

Argv (exact order):

- has / describe: `[ 'find-generic-password', '-s', 'dsh-vault', '-a', ref ]`
- get / resolve: `[ 'find-generic-password', '-s', 'dsh-vault', '-a', ref, '-w' ]`
- set: `[ 'add-generic-password', '-U', '-s', 'dsh-vault', '-a', ref, '-w', value ]`
- unset: `[ 'delete-generic-password', '-s', 'dsh-vault', '-a', ref ]`

- [ ] **Step 1: Write failing tests** in `test/keychain.test.ts`

```ts
import { describe, expect, it } from 'vitest'
import { KeychainStore, KEYCHAIN_REQUIRED, SECURITY_BIN } from '../src/keychain.ts'

function fakeExec(script: (file: string, args: readonly string[]) => { stdout?: string; stderr?: string; code: number }) {
  const calls: { file: string; args: readonly string[] }[] = []
  const exec = async (file: string, args: readonly string[]) => {
    calls.push({ file, args })
    const result = script(file, args)
    return { stdout: result.stdout ?? '', stderr: result.stderr ?? '', code: result.code }
  }
  return { exec, calls }
}

describe('KeychainStore', () => {
  it('resolve returns the password from security -w', async () => {
    const { exec, calls } = fakeExec(() => ({ code: 0, stdout: 's3cret\n' }))
    const store = new KeychainStore({ exec, platform: 'darwin' })
    await expect(store.resolve('DSH_VAULT_AABBCCDD')).resolves.toEqual({
      value: 's3cret',
      source: 'macos-keychain',
    })
    expect(calls[0]).toEqual({
      file: SECURITY_BIN,
      args: ['find-generic-password', '-s', 'dsh-vault', '-a', 'DSH_VAULT_AABBCCDD', '-w'],
    })
  })

  it('resolve maps exit 44 to undefined', async () => {
    const { exec } = fakeExec(() => ({ code: 44 }))
    const store = new KeychainStore({ exec, platform: 'darwin' })
    await expect(store.resolve('DSH_VAULT_AABBCCDD')).resolves.toBeUndefined()
  })

  it('describe uses find without -w', async () => {
    const { exec, calls } = fakeExec(() => ({ code: 0 }))
    const store = new KeychainStore({ exec, platform: 'darwin' })
    await expect(store.describe('DSH_VAULT_AABBCCDD')).resolves.toEqual({
      configured: true,
      source: 'macos-keychain',
      writable: true,
    })
    expect(calls[0]?.args).toEqual(['find-generic-password', '-s', 'dsh-vault', '-a', 'DSH_VAULT_AABBCCDD'])
  })

  it('set updates with -U -w', async () => {
    const { exec, calls } = fakeExec(() => ({ code: 0 }))
    const store = new KeychainStore({ exec, platform: 'darwin' })
    await store.set('DSH_VAULT_AABBCCDD', 'pw')
    expect(calls[0]?.args).toEqual([
      'add-generic-password', '-U', '-s', 'dsh-vault', '-a', 'DSH_VAULT_AABBCCDD', '-w', 'pw',
    ])
  })

  it('unset treats exit 44 as success', async () => {
    const { exec } = fakeExec(() => ({ code: 44 }))
    const store = new KeychainStore({ exec, platform: 'darwin' })
    await expect(store.unset('DSH_VAULT_AABBCCDD')).resolves.toBeUndefined()
  })

  it('maps cancel stderr to an error whose message matches cancelled', async () => {
    const { exec } = fakeExec(() => ({ code: 1, stderr: 'User canceled' }))
    const store = new KeychainStore({ exec, platform: 'darwin' })
    await expect(store.set('DSH_VAULT_AABBCCDD', 'pw')).rejects.toThrow(/User canceled/)
  })

  it('rejects non-darwin', async () => {
    const { exec } = fakeExec(() => ({ code: 0 }))
    const store = new KeychainStore({ exec, platform: 'linux' })
    await expect(store.resolve('DSH_VAULT_AABBCCDD')).rejects.toThrow(KEYCHAIN_REQUIRED)
  })
})
```

- [ ] **Step 2: Run** `pnpm test test/keychain.test.ts` — FAIL (module missing).
- [ ] **Step 3: Implement `src/keychain.ts`** matching the interfaces and argv above. On `code !== 0 && code !== 44`, throw `Error(stderr || 'security failed')`. Trim get stdout; empty stdout after exit 0 is undefined.
- [ ] **Step 4: Run tests — PASS.**
- [ ] **Step 5: Commit** in the nested repo: `feat: add macOS security keychain store`

### Task 2: Wire Host, drop credentials, drop shadow retry

**Files:**
- Modify: `dsh-vault/src/index.ts`
- Modify: `dsh-vault/src/service.ts` (`allocateIdentity`)
- Modify: `dsh-vault/package.json` (remove `@deepseek-ai/dsh-credentials` from devDependencies)
- Modify: `dsh-vault/test/service.test.ts` (create retry test)
- Modify: `dsh-vault/test/http.test.ts` (shadowed create case)

**Interfaces:**
- Consumes: `KeychainStore` from Task 1
- Produces: Host apply uses `new VaultSecrets(new KeychainStore())`; `inject` is `['webServer', 'tools', 'systemPrompt']`

`allocateIdentity` becomes:

```ts
private async allocateIdentity(): Promise<{ id: string; ref: string }> {
  for (let attempt = 0; attempt < ID_ATTEMPTS; attempt++) {
    const candidate = this.nextId()
    const described = await this.secrets.describe(candidate.ref)
    if (!described.configured) return candidate
  }
  throw new VaultError('index-write-failed', 'could not allocate a free vault ref')
}
```

Do not throw `shadowed` from create. Keep `shadowed` on `VaultError` / HTTP 409 / GUI string for leftover mapping; remove the HTTP test that forces create → 409.

Replace service test `create when first ref not writable retries` with `create when first ref already configured retries`: first describe `configured: true`, second `false`, expect the second id.

`VAULT_GUIDANCE` exact text:

`本机已安装 dsh-vault 插件（DSH 密码箱）：侧边栏「密码箱」入口。能力：在 GUI 增删改查账号密码；目录存 ~/.dsh/dsh-vault.json（无密文）；密码经本插件写入 macOS 登录钥匙串（/usr/bin/security，service dsh-vault）。不依赖 keyringseam。Agent 工具：vault_list 只返回元数据，vault_get 取一条密码且默认需批准；批准后密码进入对话。限制：不替代设置→模型的 API key；同用户仍可用 security find-generic-password -s dsh-vault -w 读取；单行密码；改库只走 GUI。用户提到「密码箱 / 密码 / 账号密码 / vault」时即指本插件。`

- [ ] **Step 1: Update the two tests first** so they fail against current create/shadow behavior if needed, then implement index + allocateIdentity.
- [ ] **Step 2: Run** `pnpm test` — FAIL on old shadow assertions / missing KeychainStore import until wired.
- [ ] **Step 3: Implement wiring.** `pnpm install` after package.json change.
- [ ] **Step 4: `pnpm test && pnpm typecheck && pnpm build` — PASS.**
- [ ] **Step 5: Commit** `feat: store vault secrets in login keychain`

### Task 3: Docs

**Files:**
- Modify: `dsh-vault/README.md`, `dsh-vault/README.zh.md`

**Interfaces:** none.

Rewrite storage sections to match the spec: login keychain, no credentials/keyringseam, no yaml fallback, no Touch ID claim, same-UID `security -w` limit, argv `-w` limit, re-save to migrate.

Install path stays `link:/Users/chenhaijie/workspace/dsh-plugin/dsh-vault`.

- [ ] **Step 1: Edit both READMEs.**
- [ ] **Step 2: Commit** `docs: document self-managed keychain backend`

---

## Spec coverage

| Spec | Task |
|------|------|
| No credentials inject / no credentialRef | 2 |
| service `dsh-vault` / account ref | 1 |
| security argv table | 1 |
| exit 44 / cancel / non-darwin | 1 |
| create no env shadow | 2 |
| guidance text | 2 |
| README limits | 3 |
| mock execFile only | 1 |
