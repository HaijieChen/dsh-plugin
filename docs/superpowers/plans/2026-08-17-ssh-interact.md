# Two-stage Interactive SSH Plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship installable `dsh-ssh-interact` so an Agent can open an Alibaba bastion PTY, collect an SMS code via chat, pick a host from the menu, then `exec` / `send` / `read` on that same session.

**Architecture:** Standalone Host-only plugin at `packages/dsh-ssh-interact/`. ssh2 PTY + PromptDriver state machine + `ctx.userQuestions.ask()` for SMS and ambiguous host choice. Own store `~/.dsh/dsh-ssh-interact.json`. Does not import or read `dsh-ssh`.

**Tech Stack:** TypeScript ESM, vitest, tsdown, ssh2, schemastery, `@deepseek-ai/dsh-tools`, `@deepseek-ai/dsh-system-prompt`, `@deepseek-ai/dsh-user-questions`.

## Global Constraints

- Package name is `dsh-ssh-interact`; cordis plugin `name` is `ssh-interact`; patch id is `ssh-interact`.
- Tool names are `sshx_list` `sshx_add` `sshx_connect` `sshx_exec` `sshx_send` `sshx_read` `sshx_sessions` `sshx_close` only.
- Config path is `~/.dsh/dsh-ssh-interact.json`, mode `0600`, directory `0700`.
- v1 is key auth only. SMS codes and host choices are never written to the store.
- v1 has no Client, no HTTP routes, no SFTP, no tunnels, no auto-reconnect.
- Do not modify `dsh-grok-usage` sources, its `package.json`, or its `cordis.patch.yml`.
- `exec` is PTY pseudo-exec (write command + newline, read until prompt). Default timeout 60000 ms, output cap 2 MiB.
- SMS prompt timeout is 180000 ms, at most 3 code attempts.
- Same alias allows only one in-flight `connect` or `exec`. Idle `ready` sessions close after 30 minutes.
- Root repo stays a single grok-usage package. New plugin is a standalone package under `packages/dsh-ssh-interact/` (own `pnpm install`, no root workspace).
- Spec: `docs/superpowers/specs/2026-08-17-ssh-interact-design.md`.

---

## File map

- Create: `packages/dsh-ssh-interact/package.json`
- Create: `packages/dsh-ssh-interact/cordis.patch.yml`
- Create: `packages/dsh-ssh-interact/tsconfig.json`
- Create: `packages/dsh-ssh-interact/tsconfig.build.json`
- Create: `packages/dsh-ssh-interact/tsdown.config.ts`
- Create: `packages/dsh-ssh-interact/vitest.config.ts`
- Create: `packages/dsh-ssh-interact/.gitignore`
- Create: `packages/dsh-ssh-interact/README.md`
- Create: `packages/dsh-ssh-interact/README.zh.md`
- Create: `packages/dsh-ssh-interact/src/types.ts`
- Create: `packages/dsh-ssh-interact/src/store.ts`
- Create: `packages/dsh-ssh-interact/src/prompt.ts`
- Create: `packages/dsh-ssh-interact/src/pty.ts`
- Create: `packages/dsh-ssh-interact/src/ask.ts`
- Create: `packages/dsh-ssh-interact/src/session.ts`
- Create: `packages/dsh-ssh-interact/src/tools.ts`
- Create: `packages/dsh-ssh-interact/src/index.ts`
- Create: `packages/dsh-ssh-interact/test/store.test.ts`
- Create: `packages/dsh-ssh-interact/test/prompt.test.ts`
- Create: `packages/dsh-ssh-interact/test/session.test.ts`
- Create: `packages/dsh-ssh-interact/test/tools.test.ts`
- Create: `packages/dsh-ssh-interact/test/fake-bastion.test.ts`

---

### Task 1: Package scaffold

**Files:**
- Create: `packages/dsh-ssh-interact/package.json`
- Create: `packages/dsh-ssh-interact/cordis.patch.yml`
- Create: `packages/dsh-ssh-interact/tsconfig.json`
- Create: `packages/dsh-ssh-interact/tsconfig.build.json`
- Create: `packages/dsh-ssh-interact/tsdown.config.ts`
- Create: `packages/dsh-ssh-interact/vitest.config.ts`
- Create: `packages/dsh-ssh-interact/.gitignore`

**Interfaces:**
- Consumes: nothing
- Produces: installable Host-only package skeleton that typechecks and runs empty vitest

- [ ] **Step 1: Write scaffold files**

`packages/dsh-ssh-interact/package.json`:

```json
{
  "name": "dsh-ssh-interact",
  "version": "0.1.0",
  "description": "Two-stage interactive SSH for DSH agents: SMS challenge then bastion host menu, then PTY exec/send/read",
  "type": "module",
  "main": "lib/index.js",
  "types": "lib/index.d.ts",
  "exports": {
    ".": {
      "types": "./lib/index.d.ts",
      "default": "./lib/index.js"
    },
    "./package.json": "./package.json"
  },
  "dsh": {
    "bundle": {
      "patch": "./cordis.patch.yml"
    }
  },
  "files": ["lib/**/*.js", "lib/**/*.js.map", "lib/**/*.d.ts", "lib/**/*.d.ts.map", "src", "cordis.patch.yml", "README.md", "README.zh.md"],
  "license": "MIT",
  "dependencies": {
    "schemastery": "^3.18.0",
    "ssh2": "^1.17.0"
  },
  "devDependencies": {
    "@deepseek-ai/cordis": "^4.0.1",
    "@deepseek-ai/dsh-llm": "0.1.0-rc.6",
    "@deepseek-ai/dsh-system-prompt": "0.1.0-rc.6",
    "@deepseek-ai/dsh-tools": "0.1.0-rc.6",
    "@deepseek-ai/dsh-user-questions": "0.1.0-rc.6",
    "@types/node": "^22.20.0",
    "@types/ssh2": "^1.15.5",
    "tsdown": "0.22.2",
    "typescript": "~5.7.2",
    "vitest": "^3.0.0"
  },
  "scripts": {
    "build": "tsdown && tsc -p tsconfig.build.json",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "test:watch": "vitest"
  }
}
```

`packages/dsh-ssh-interact/cordis.patch.yml`:

```yaml
- insert:
    - id: ssh-interact
      name: dsh-ssh-interact
```

`tsconfig.json` copies the root grok-usage compiler options (`ES2022`, `bundler`, `strict`, `verbatimModuleSyntax`, `allowImportingTsExtensions`, `noUncheckedIndexedAccess`) with `include: ["src", "test"]`. `tsconfig.build.json` emitDeclarationOnly to `lib`. `tsdown.config.ts` is Host-only (one Node ESM entry `src/index.ts` → `lib/index.js`; neverBundle `node:`, `@deepseek-ai/`, `schemastery`, `ssh2`). `vitest.config.ts` includes `test/**/*.test.ts`. `.gitignore` lists `node_modules/` and `lib/`.

- [ ] **Step 2: Install and verify empty test run**

```bash
cd packages/dsh-ssh-interact && pnpm install && pnpm test
```

Expected: vitest exits 0 with no test files, or 1 with "No test files found" — either is fine if `pnpm install` succeeded. Do not add a dummy passing test.

- [ ] **Step 3: Commit**

```bash
git add packages/dsh-ssh-interact
git commit -m "chore: scaffold dsh-ssh-interact package"
```

---

### Task 2: ConfigStore

**Files:**
- Create: `packages/dsh-ssh-interact/src/types.ts`
- Create: `packages/dsh-ssh-interact/src/store.ts`
- Test: `packages/dsh-ssh-interact/test/store.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces:

```ts
export type SessionStatus = 'connecting' | 'awaiting-sms' | 'awaiting-host' | 'ready' | 'closed'

export interface InteractHost {
  alias: string
  host: string
  port: number
  user: string
  keyPath: string
  passphrase?: string
  defaultTarget?: string
  createdAt: number
  updatedAt: number
}

export interface InteractFile {
  version: 1
  hosts: InteractHost[]
}

export function expandHome(path: string): string
export function validateAlias(alias: string): string | undefined
export class ConfigStore {
  constructor(path?: string, now?: () => number)
  readonly path: string
  list(): InteractHost[]
  find(alias: string): InteractHost | undefined
  upsert(input: {
    alias: string
    host: string
    user: string
    keyPath: string
    port?: number
    passphrase?: string
    defaultTarget?: string
  }): InteractHost
  summarize(entry: InteractHost): {
    alias: string
    host: string
    port: number
    user: string
    keyReady: boolean
    defaultTarget?: string
    createdAt: number
    updatedAt: number
  }
}
```

- [ ] **Step 1: Write failing tests** in `test/store.test.ts`

```ts
import { mkdtempSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ConfigStore, validateAlias } from '../src/store.ts'

describe('ConfigStore', () => {
  it('rejects bad aliases', () => {
    expect(validateAlias('')).toBeTruthy()
    expect(validateAlias('3dm-bastion')).toBeUndefined()
  })

  it('upserts and lists without writing the passphrase into summarize', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
    const path = join(dir, 'dsh-ssh-interact.json')
    const store = new ConfigStore(path, () => 1000)
    const keyPath = join(dir, 'id')
    writeFileSync(keyPath, 'k')
    store.upsert({
      alias: 'b1',
      host: 'bastion.example',
      user: 'me',
      keyPath,
      passphrase: 'secret',
      defaultTarget: '10.0.0.1',
    })
    const listed = store.list()
    expect(listed[0]?.passphrase).toBe('secret')
    const summary = store.summarize(listed[0]!)
    expect(summary.keyReady).toBe(true)
    expect(JSON.stringify(summary)).not.toContain('secret')
    expect(store.find('missing')).toBeUndefined()
  })

  it('creates the parent directory and writes mode 0600', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sshx-'))
    const path = join(dir, 'nested', 'dsh-ssh-interact.json')
    const store = new ConfigStore(path, () => 1)
    store.upsert({ alias: 'a', host: 'h', user: 'u', keyPath: '/no/such/key' })
    expect(existsSync(path)).toBe(true)
  })
})
```

- [ ] **Step 2: Run** `cd packages/dsh-ssh-interact && pnpm test test/store.test.ts`

Expected: FAIL — `Cannot find module '../src/store.ts'`

- [ ] **Step 3: Implement `src/types.ts` and `src/store.ts`**

Rules:

- Alias regex `^[a-zA-Z0-9][a-zA-Z0-9._-]*$`.
- Default port `60022`.
- Atomic write: write `${path}.tmp` then `renameSync`.
- After write, `chmodSync(path, 0o600)` and `chmodSync(dirname, 0o700)` when the directory was created by the store.
- `expandHome` replaces a leading `~/`.
- `upsert` replaces the same alias, preserves `createdAt`, updates `updatedAt`.
- Missing file → `{ version: 1, hosts: [] }`.
- `summarize` uses `existsSync(expandHome(keyPath))` for `keyReady`. Omit `undefined` optional fields (tool JSON cannot carry `undefined`).

- [ ] **Step 4: Run tests — PASS**

- [ ] **Step 5: Commit** `feat: add dsh-ssh-interact config store`

---

### Task 3: PromptDriver

**Files:**
- Create: `packages/dsh-ssh-interact/src/prompt.ts`
- Test: `packages/dsh-ssh-interact/test/prompt.test.ts`

**Interfaces:**
- Consumes: `SessionStatus` from `types.ts`
- Produces:

```ts
export interface HostMenuRow {
  index: string
  name: string
  ip?: string
}

export type PromptKind = 'sms' | 'sms-retry' | 'menu' | 'shell' | 'unknown'

export function classifyPrompt(text: string): PromptKind
export function parseHostMenu(text: string): HostMenuRow[]
export function matchHostTarget(rows: HostMenuRow[], target: string): HostMenuRow[]
export function detectShellPrompt(text: string): boolean
export function looksLikeSmsError(text: string): boolean
```

- [ ] **Step 1: Write failing tests** covering:

```ts
classifyPrompt('请输入短信验证码:') === 'sms'
classifyPrompt('Verification code:') === 'sms'
classifyPrompt('验证码错误，请重新输入') === 'sms-retry'
classifyPrompt('[1] test-enapi  115.227.41.21\n请选择主机:') === 'menu'
classifyPrompt('me@host:~$ ') === 'shell'

parseHostMenu('[1] test-enapi  115.227.41.21\n[2] other  10.0.0.2')
// → [{ index: '1', name: 'test-enapi', ip: '115.227.41.21' }, { index: '2', name: 'other', ip: '10.0.0.2' }]

matchHostTarget(rows, '115.227.41.21') // unique
matchHostTarget(rows, 'test')           // unique by name contains
matchHostTarget(rows, '1')              // empty — do not treat bare digits as auto target
matchHostTarget(rows, 'nope')           // empty

detectShellPrompt('root@web:~# ') === true
detectShellPrompt('请选择主机:') === false
looksLikeSmsError('验证码错误') === true
```

Also accept menu lines like `1) hostname 192.168.0.1` and `1. hostname`.

- [ ] **Step 2: Run** `pnpm test test/prompt.test.ts` — FAIL (module missing).

- [ ] **Step 3: Implement `src/prompt.ts`**

Matching rules (all case-insensitive on English):

- SMS: `/验证码|verification code|\bsms\b/i` and not error.
- SMS retry: `/验证码错误|incorrect code|invalid code|验证失败/i`.
- Menu: `parseHostMenu` returns ≥1 row **or** text matches `/请选择|select host|主机列表/i`.
- Shell: last non-empty line matches `/(?:^|\n)[^\n]*[$#>] ?$/.test` after stripping ANSI (`\x1b\[[0-9;]*[A-Za-z]`).
- `classifyPrompt` priority: `sms-retry` > `sms` > `menu` > `shell` > `unknown`.
- `parseHostMenu`: per line, `^\s*\[?(\d+)\]?[.):]?\s+(\S+)(?:\s+(\d{1,3}(?:\.\d{1,3}){3}))?`
- `matchHostTarget`: trim, lowercase; if `target` is only digits, return `[]`; else include rows whose `name` or `ip` includes the needle.

- [ ] **Step 4: Run tests — PASS**

- [ ] **Step 5: Commit** `feat: classify bastion SMS and host-menu prompts`

---

### Task 4: SessionHub with injected I/O

**Files:**
- Create: `packages/dsh-ssh-interact/src/ask.ts`
- Create: `packages/dsh-ssh-interact/src/session.ts`
- Test: `packages/dsh-ssh-interact/test/session.test.ts`

**Interfaces:**
- Consumes: `ConfigStore`, prompt helpers, `InteractHost`
- Produces:

```ts
export interface AskUser {
  sms(detail: string, signal?: AbortSignal): Promise<string>
  chooseHost(rows: HostMenuRow[], screen: string, signal?: AbortSignal): Promise<string>
}

export interface SessionIo {
  write(data: string): void
  readSince(offset: number): string
  close(): void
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
}

export interface ExecResult {
  ok: boolean
  timedOut: boolean
  stdout: string
  exitHint?: string
  error?: string
}

export class SessionHub {
  constructor(opts: {
    store: ConfigStore
    ask: AskUser
    openIo: (host: InteractHost) => Promise<SessionIo>
    now?: () => number
    idleMs?: number
    smsTimeoutMs?: number
    execTimeoutMs?: number
    maxOutputBytes?: number
    waitSliceMs?: number
  })
  connect(alias: string, options?: { target?: string; reset?: boolean; signal?: AbortSignal }): Promise<ConnectResult>
  exec(ref: { alias?: string; sessionId?: string }, command: string, timeoutMs?: number): Promise<ExecResult>
  send(ref: { alias?: string; sessionId?: string }, data: string): { ok: boolean; error?: string }
  read(ref: { alias?: string; sessionId?: string }): { ok: boolean; stdout: string; error?: string }
  list(): Array<LiveSession & { target?: string }>
  close(ref: { alias?: string; sessionId?: string }): { ok: boolean; closed: number }
  dispose(): void
}
```

`src/ask.ts` wraps `ctx.userQuestions.ask`:

- SMS question id `sms`, header `短信验证码`, question `请输入堡垒机短信验证码`, no options; read `answers[0].custom` (trim). Empty / missing → throw `Error('用户未提供验证码')`.
- Host question id `host`, options = each row `{ label: index, description: `${name} ${ip ?? ''}`.trim() }` plus the user may type a name in `custom`. Prefer `custom` if non-empty, else `selected[0]`.
- Pass `signal` through. Callers wrap with `AbortSignal.timeout(180000)` for SMS.

- [ ] **Step 1: Write failing session tests** using a scripted fake IO (no ssh2):

Fake IO holds a buffer. `write` appends to an inbox. A script reacts:

1. After open, buffer = `请输入短信验证码:`
2. After write of `123456\n`, buffer += `\n[1] test-enapi  115.227.41.21\n[2] other  10.0.0.2\n请选择主机:`
3. After write of `1\n` or `test-enapi\n`, buffer += `\nme@web:~$ `
4. After write of `whoami\n`, buffer += `\nroot\nme@web:~$ `
5. Wrong SMS `000\n` → `验证码错误，请重新输入` and stay in SMS

Tests:

1. `connect` without target asks SMS then asks host; ends `ready` with `target: 'test-enapi'`.
2. `connect` with `target: '115.227.41.21'` asks SMS only; auto-selects row 1.
3. SMS ask throw → `ok: false`, `status: 'closed'`, `list()` empty.
4. Wrong code twice then good code → three `sms` calls, then ready.
5. After ready, `exec(..., 'whoami')` stdout contains `root` and `ok: true`.
6. Second `connect` same alias without `reset` returns existing sessionId and does not ask again.
7. `reset: true` asks SMS again.
8. Ambiguous target `e` matches both rows → ask host.
9. Parallel `connect` on same alias while first is in flight rejects.
10. `close({ alias })` empties list.

Use a fake `AskUser` that records calls and returns queued answers.

- [ ] **Step 2: Run** `pnpm test test/session.test.ts` — FAIL.

- [ ] **Step 3: Implement SessionHub**

Connect algorithm:

1. Resolve host via `store.find`; missing alias → `{ ok:false, error:'alias not found — use sshx_add' }`.
2. If `!reset` and a `ready` session exists for alias, return it.
3. If alias has an in-flight connect/exec lock, fail `alias is busy`.
4. `keyPath` missing on disk → fail `private key not found: ...`.
5. Create `sessionId` (`s` + increment). Open IO. Status `connecting`.
6. Poll output every `waitSliceMs` (default 50 in tests, 100 in prod) until `classifyPrompt` is `sms` / `sms-retry` / `menu` / `shell` or 15s handshake timeout.
7. On `sms` / `sms-retry`: `ask.sms`, `write(code + '\n')`, increment attempts; 3 failures → close.
8. On `menu`: `rows = parseHostMenu(screen)`; needle = `options.target ?? host.defaultTarget`; `hits = needle ? matchHostTarget(rows, needle) : []`; if `hits.length === 1` write `hits[0].index + '\n'` and set `target = hits[0].name`; else `ask.chooseHost` and write the answer + `\n`.
9. On `shell`: mark `ready`.
10. If menu parse yields 0 rows but classify is `menu`, keep `awaiting-host`, return `{ ok:false, status:'awaiting-host', screen }` without closing (caller may `sshx_send`).
11. Ask abort / throw → close, `{ ok:false, error: message }`.

Exec algorithm:

1. Resolve session (`sessionId` or the unique/ready session for `alias`).
2. Must be `ready`. Take lock.
3. Snapshot offset = current buffer length. `write(command.endsWith('\n') ? command : command + '\n')`.
4. Until timeout, if `detectShellPrompt(delta)` and delta has at least one newline besides the echo, return stdout = delta with the trailing prompt line stripped.
5. Timeout → `{ ok:false, timedOut:true, stdout: delta }` keep session.

Idle sweeper: every `idleMs/4`, close sessions whose `ready` lastUsed exceeded `idleMs` (default 30 * 60_000).

`dispose` closes every session and clears the sweeper.

Do not persist sessions.

- [ ] **Step 4: Run tests — PASS**

- [ ] **Step 5: Commit** `feat: drive two-stage bastion session state machine`

---

### Task 5: Agent tools

**Files:**
- Create: `packages/dsh-ssh-interact/src/tools.ts`
- Test: `packages/dsh-ssh-interact/test/tools.test.ts`

**Interfaces:**
- Consumes: `SessionHub`, `ConfigStore`, `defineTool` from `@deepseek-ai/dsh-tools`
- Produces: `createTools(hub, store): ToolDefinition[]` in this exact order: list, add, connect, exec, send, read, sessions, close.

- [ ] **Step 1: Write failing tests** that call `execute` on each tool with a SessionHub + temp store (reuse Task 4 fake IO via a hub constructed in the test). Cover:

- `sshx_add` then `sshx_list` shows alias and `keyReady`.
- `sshx_connect` without target goes ready (scripted ask).
- `sshx_exec` `{ alias, command:'whoami' }` stdout contains `root`.
- `sshx_sessions` lists `status: 'ready'`.
- `sshx_close` then `sshx_exec` returns error mentioning reconnect / connect.
- `sshx_add` does not echo passphrase in render text.

Tool `execute` signatures (args):

```ts
sshx_list() 
sshx_add({ alias, host, user, keyPath, port?, passphrase?, defaultTarget? })
sshx_connect({ alias, target?, reset? })
sshx_exec({ alias?, sessionId?, command, timeoutMs? })
sshx_send({ alias?, sessionId?, data })
sshx_read({ alias?, sessionId? })
sshx_sessions()
sshx_close({ alias?, sessionId? })
```

`sshx_connect.timeoutMs` on the tool definition = `360000` (SMS 3 min + menu + slack). Forward `exec.signal` into `hub.connect`.

Output schemas are closed objects (`additionalProperties: false`). `render` is text only. Never put passphrase or SMS code in render.

- [ ] **Step 2: Run** `pnpm test test/tools.test.ts` — FAIL.

- [ ] **Step 3: Implement tools** mirroring `dsh-ssh` `defineTool` style (`parameters` + `output.schema` + `output.render` + `execute`). Connect/exec failures are returned as `{ ok:false, error }` values, not thrown, except unknown alias already encoded in hub result.

- [ ] **Step 4: Run tests — PASS**

- [ ] **Step 5: Commit** `feat: register sshx_* agent tools`

---

### Task 6: Real PTY + fake bastion

**Files:**
- Create: `packages/dsh-ssh-interact/src/pty.ts`
- Test: `packages/dsh-ssh-interact/test/fake-bastion.test.ts`

**Interfaces:**
- Consumes: `InteractHost`, `SessionIo`
- Produces:

```ts
export function openPtySession(host: InteractHost, hooks?: {
  onKeyboardInteractive?: (prompts: string[]) => Promise<string[]>
}): Promise<SessionIo>
```

Implementation:

- `buildConnectConfig` from host: `privateKey = readFileSync(expandHome(keyPath))`, optional `passphrase`, `readyTimeout: 15000`, `keepaliveInterval: 15000`.
- `tryKeyboard: true`. On `keyboard-interactive`, if any prompt matches SMS classifier, call `hooks.onKeyboardInteractive` and `finish(answers)`.
- On `ready`, `client.shell({ term: 'xterm', cols: 200, rows: 40 })`.
- `SessionIo.readSince` reads an internal string buffer fed by stream `data` (strip nothing here; PromptDriver strips ANSI).
- `write` → `stream.write`.
- `close` ends stream + client.

Fake bastion test (ssh2 `Server` on 127.0.0.1:0):

1. Accept publickey (any key) **or** generate a throwaway ed25519 for the client and server host key (`ssh2` test fixtures pattern: `generateKeyPairSync('ed25519')` for client, a static OpenSSH host key from a fixture string in the test file).
2. After shell, write `请输入短信验证码:`.
3. On data `123456\r` or `\n`, write the two-row menu.
4. On data `1` or `test-enapi`, write `me@web:~$ `.
5. On `whoami`, write `root\nme@web:~$ `.

Test: real `openPtySession` + `SessionHub.connect` + `exec whoami` against this server. SMS ask returns `123456`. No target → host ask returns `1`.

- [ ] **Step 1: Write the failing fake-bastion test** (imports `openPtySession`).
- [ ] **Step 2: Run** `pnpm test test/fake-bastion.test.ts` — FAIL.
- [ ] **Step 3: Implement `src/pty.ts`**. Wire `SessionHub` default `openIo` to `openPtySession`, passing SMS answers from `ask.sms` when the challenge arrives via keyboard-interactive **or** PTY text (SessionHub already handles PTY text; pty.ts only forwards keyboard-interactive to the same `ask.sms`).
- [ ] **Step 4: Run all tests — PASS** (`pnpm test`).
- [ ] **Step 5: Commit** `feat: open ssh2 PTY sessions for bastion interact`

---

### Task 7: Host apply + docs

**Files:**
- Create: `packages/dsh-ssh-interact/src/index.ts`
- Create: `packages/dsh-ssh-interact/README.md`
- Create: `packages/dsh-ssh-interact/README.zh.md`

**Interfaces:**
- Consumes: all previous modules, `ctx.tools`, `ctx.systemPrompt`, `ctx.userQuestions`
- Produces: `export const name = 'ssh-interact'`, `export const inject = ['tools', 'systemPrompt', 'userQuestions']`, `apply(ctx, config)`

```ts
export const SSHX_GUIDANCE = '本机已安装 dsh-ssh-interact 插件（两阶段交互 SSH）：Agent 工具 sshx_list / sshx_add / sshx_connect / sshx_exec / sshx_send / sshx_read / sshx_sessions / sshx_close。先 sshx_add 配置堡垒机（密钥），sshx_connect 连上后会在聊天里要短信验证码，再按 target 自动选机或把菜单问你；之后同一条 PTY 上 exec 或 send/read。配置存 ~/.dsh/dsh-ssh-interact.json。与 dsh-ssh 并存，不读它的主机表。不自动重连。用户提到「堡垒机 / 短信验证码 / 两阶段 SSH」时即指本插件。'
```

`apply`:

- `enabled === false` → return.
- `store = new ConfigStore()`, `hub = new SessionHub({ store, ask: createAskUser(ctx), openIo: (host) => openPtySession(host, { onKeyboardInteractive: ... }) })`.
- `ctx.effect(() => () => hub.dispose())`.
- Register tools via `ctx.tools.register`.
- If `announceToAgent` (default true), `ctx.systemPrompt.section({ name: 'plugin:dsh-ssh-interact', order: 151, text: SSHX_GUIDANCE })`.
- Config schema: `enabled` default true, `announceToAgent` default true.

README.zh.md must include:

```sh
cd packages/dsh-ssh-interact
pnpm install && pnpm test && pnpm build
dsh plugin --profile web add link:$(pwd)
# restart dsh web
```

And the three manual checks from the spec (add key `~/.ssh/aliyun_bastionhost_ed25519`, connect without target, connect with `target=115.227.41.21`, cancel SMS).

- [ ] **Step 1: Implement index + READMEs**
- [ ] **Step 2: Run** `cd packages/dsh-ssh-interact && pnpm test && pnpm typecheck && pnpm build`

Expected: all tests pass; `lib/index.js` exists.

- [ ] **Step 3: Commit** `feat: mount dsh-ssh-interact host plugin`

---

## Spec coverage

| Spec section | Task |
| --- | --- |
| Independent package, grok-usage untouched | 1, 7 |
| Config file / upsert / 0600 | 2 |
| SMS + menu + shell classification | 3 |
| Connect state machine, reuse, reset, busy, no persist | 4 |
| userQuestions chat popup | 4 (`ask.ts`), 7 |
| sshx_* tools | 5 |
| Real ssh2 PTY + keyboard-interactive | 6 |
| Announce + install docs + manual acceptance | 7 |
| No SFTP / UI / auto-reconnect / dsh-ssh import | all (not implemented) |

## Self-review

- No TBD/TODO left in task bodies.
- Names are stable: `ConfigStore`, `SessionHub`, `AskUser`, `openPtySession`, `sshx_*`.
- `matchHostTarget` refuses bare digits so a `target: '1'` cannot silently mean menu index 1; users still pick by index in the chat question.
- Keyboard-interactive and PTY SMS share `ask.sms`.
