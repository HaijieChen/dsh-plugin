# Environment Release Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship installable `dsh-release-board` — a per-workspace environment backlog (SQL / env / other) with a sidebar UI and current-session agent tools that only record and check off work.

**Architecture:** Standalone Host + Client package at `packages/dsh-release-board/`. Pure `model` mutates an in-memory `ReleaseFile`; `store` atomically writes `<workspace>/.dsh/release-board.json` (or configured absolute `storePath`); loopback HTTP serves the sidebar; `defineTool` registers six current-session tools. Client injects a sidebar row + center-column overlay the same way task-board/SSH do, because official sidebar slots are single-occupant.

**Tech Stack:** TypeScript ESM, vitest, tsdown, React 18 (client), schemastery, `@deepseek-ai/dsh-host-webserver`, `@deepseek-ai/dsh-tools`, `@deepseek-ai/dsh-system-prompt`, `@deepseek-ai/dsh-client-runtime`.

## Global Constraints

- Package name is `dsh-release-board`; cordis plugin `name` is `release-board`; patch id is `release-board`.
- Routes live under `/plugins/dsh-release-board`. File default is `<workspace>/.dsh/release-board.json`, mode `0600`.
- Tool names are only `release_envs` `release_items` `release_add` `release_update` `release_done` `release_reopen`.
- Plugin never executes SQL, never writes remote env, never calls SSH.
- Do not modify `dsh-grok-usage` sources, its `package.json`, or its `cordis.patch.yml`.
- Root repo stays a single grok-usage package. New plugin is standalone under `packages/dsh-release-board/` (own `pnpm install`, no root workspace).
- Client/tool payloads are leaf JSON only. Env values are never logged and never appear in tool `render` text.
- Copy is Chinese. Official sidebar has no page slot — use DOM injection + `dsh-panel-activate`, do not register onto `sidebar` / `sidebar.workspaces` / `sidebar.settings`.
- Spec: `docs/superpowers/specs/2026-08-17-release-board-design.md`.

---

## File map

- Create: `packages/dsh-release-board/package.json`
- Create: `packages/dsh-release-board/cordis.patch.yml`
- Create: `packages/dsh-release-board/tsconfig.json`
- Create: `packages/dsh-release-board/tsconfig.build.json`
- Create: `packages/dsh-release-board/tsdown.config.ts`
- Create: `packages/dsh-release-board/vitest.config.ts`
- Create: `packages/dsh-release-board/.gitignore`
- Create: `packages/dsh-release-board/README.md`
- Create: `packages/dsh-release-board/README.zh.md`
- Create: `packages/dsh-release-board/src/types.ts`
- Create: `packages/dsh-release-board/src/model.ts`
- Create: `packages/dsh-release-board/src/paths.ts`
- Create: `packages/dsh-release-board/src/store.ts`
- Create: `packages/dsh-release-board/src/http.ts`
- Create: `packages/dsh-release-board/src/routes.ts`
- Create: `packages/dsh-release-board/src/tools.ts`
- Create: `packages/dsh-release-board/src/index.ts`
- Create: `packages/dsh-release-board/src/client/index.ts`
- Create: `packages/dsh-release-board/src/client/api.ts`
- Create: `packages/dsh-release-board/src/client/styles.ts`
- Create: `packages/dsh-release-board/src/client/sidebar-entry.ts`
- Create: `packages/dsh-release-board/src/client/view-mount.tsx`
- Create: `packages/dsh-release-board/src/client/App.tsx`
- Create: `packages/dsh-release-board/src/client/forms.tsx`
- Create: `packages/dsh-release-board/test/model.test.ts`
- Create: `packages/dsh-release-board/test/paths.test.ts`
- Create: `packages/dsh-release-board/test/store.test.ts`
- Create: `packages/dsh-release-board/test/http.test.ts`
- Create: `packages/dsh-release-board/test/tools.test.ts`

---

### Task 1: Package scaffold

**Files:**
- Create: `packages/dsh-release-board/package.json`
- Create: `packages/dsh-release-board/cordis.patch.yml`
- Create: `packages/dsh-release-board/tsconfig.json`
- Create: `packages/dsh-release-board/tsconfig.build.json`
- Create: `packages/dsh-release-board/tsdown.config.ts`
- Create: `packages/dsh-release-board/vitest.config.ts`
- Create: `packages/dsh-release-board/.gitignore`

**Interfaces:**
- Consumes: nothing
- Produces: installable Host+Client package skeleton that typechecks and runs empty vitest

- [ ] **Step 1: Write scaffold files**

`packages/dsh-release-board/package.json`:

```json
{
  "name": "dsh-release-board",
  "version": "0.1.0",
  "description": "Per-workspace environment release backlog: SQL, env vars, and other items with sidebar UI and current-session agent tools",
  "type": "module",
  "main": "lib/index.js",
  "types": "lib/index.d.ts",
  "exports": {
    ".": {
      "types": "./lib/index.d.ts",
      "default": "./lib/index.js"
    },
    "./client": {
      "types": "./lib/client/index.d.ts",
      "default": "./lib/client.js"
    },
    "./package.json": "./package.json"
  },
  "dsh": {
    "bundle": {
      "patch": "./cordis.patch.yml"
    },
    "client": {
      "inject": [
        "@deepseek-ai/dsh-client-runtime"
      ],
      "platform": "web"
    }
  },
  "files": ["lib/**/*.js", "lib/**/*.js.map", "lib/**/*.d.ts", "lib/**/*.d.ts.map", "src", "cordis.patch.yml", "README.md", "README.zh.md"],
  "license": "MIT",
  "peerDependencies": {
    "react": "^18.2.0",
    "react-dom": "^18.2.0"
  },
  "dependencies": {
    "schemastery": "^3.18.0"
  },
  "devDependencies": {
    "@deepseek-ai/cordis": "^4.0.1",
    "@deepseek-ai/dsh-client-runtime": "0.1.0-rc.6",
    "@deepseek-ai/dsh-host-webserver": "0.1.0-rc.6",
    "@deepseek-ai/dsh-system-prompt": "0.1.0-rc.6",
    "@deepseek-ai/dsh-tools": "0.1.0-rc.6",
    "@types/node": "^22.20.0",
    "@types/react": "~18.3.1",
    "@types/react-dom": "~18.3.1",
    "react": "^18.3.1",
    "react-dom": "^18.3.1",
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

`packages/dsh-release-board/cordis.patch.yml`:

```yaml
- insert:
    - id: release-board
      name: dsh-release-board
```

`tsconfig.json` copies root grok-usage compiler options (`ES2022`, `bundler`, `strict`, `jsx: react-jsx`, `verbatimModuleSyntax`, `allowImportingTsExtensions`, `noUncheckedIndexedAccess`) with `include: ["src", "test"]`. `tsconfig.build.json` emitDeclarationOnly to `lib`. `vitest.config.ts` includes `test/**/*.test.ts`. `.gitignore` lists `node_modules/` and `lib/`.

`tsdown.config.ts` (two entries, same ModuleLoader wrap as grok-usage, id `dsh-release-board`):

```ts
import { defineConfig } from 'tsdown'

export default defineConfig([
  {
    entry: { index: 'src/index.ts' },
    format: ['esm'],
    platform: 'node',
    dts: false,
    clean: false,
    outDir: 'lib',
    outputOptions: { entryFileNames: 'index.js' },
    deps: { neverBundle: [/^node:/, /^@deepseek-ai\//, 'schemastery'] },
  },
  {
    entry: { client: 'src/client/index.ts' },
    format: ['cjs'],
    platform: 'browser',
    dts: false,
    clean: false,
    outDir: 'lib',
    outputOptions: { entryFileNames: 'client.js' },
    banner: `window.__ModuleLoader__.load({
  id: 'dsh-release-board',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports`,
    footer: `    return module.exports
  },
})`,
    deps: { neverBundle: [/^@deepseek-ai\//, 'react', 'react/jsx-runtime', 'react-dom'] },
  },
])
```

Do not add `src/index.ts` yet (Task 6). Empty test run is fine.

- [ ] **Step 2: Install and verify empty test run**

```bash
cd packages/dsh-release-board && pnpm install && pnpm test
```

Expected: vitest exits 0 with no test files, or 1 with "No test files found" — either is fine if `pnpm install` succeeded. Do not add a dummy passing test.

- [ ] **Step 3: Commit**

```bash
git add packages/dsh-release-board
git commit -m "chore: scaffold dsh-release-board package"
```

---

### Task 2: types + model

**Files:**
- Create: `packages/dsh-release-board/src/types.ts`
- Create: `packages/dsh-release-board/src/model.ts`
- Test: `packages/dsh-release-board/test/model.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces:

```ts
export type ItemType = 'sql' | 'env' | 'other'
export type ItemStatus = 'open' | 'archived'
export type EnvAction = 'set' | 'unset'
export interface Environment { id: string; name: string; createdAt: string }
export interface ReleaseItem {
  id: string; envId: string; type: ItemType; title: string; status: ItemStatus
  createdAt: string; updatedAt: string; archivedAt?: string; note?: string
  sql?: { statement: string; database?: string }
  env?: { key: string; value?: string; action: EnvAction }
  other?: { detail?: string }
}
export interface ReleaseFile { version: 1; environments: Environment[]; items: ReleaseItem[] }
export type ModelResult<T> = { ok: true; value: T } | { ok: false; error: string }
export const EMPTY_FILE: ReleaseFile
export function parseReleaseFile(raw: unknown): ModelResult<ReleaseFile>
export function createEnvironment(file: ReleaseFile, input: { id: string; name: string; now: string }): ModelResult<ReleaseFile>
export function renameEnvironment(file: ReleaseFile, input: { id: string; name: string }): ModelResult<ReleaseFile>
export function deleteEnvironment(file: ReleaseFile, input: { id: string }): ModelResult<ReleaseFile>
export function addItem(file: ReleaseFile, input: {
  id: string; now: string; envId: string; type: ItemType; title: string
  sql?: { statement: string; database?: string }
  env?: { key: string; value?: string; action: EnvAction }
  other?: { detail?: string }
  note?: string
}): ModelResult<ReleaseFile>
export function updateItem(file: ReleaseFile, input: {
  id: string; now: string; title?: string; note?: string
  sql?: { statement?: string; database?: string }
  env?: { key?: string; value?: string; action?: EnvAction }
  other?: { detail?: string }
}): ModelResult<ReleaseFile>
export function archiveItem(file: ReleaseFile, input: { id: string; now: string }): ModelResult<ReleaseFile>
export function reopenItem(file: ReleaseFile, input: { id: string; now: string }): ModelResult<ReleaseFile>
export function listItems(file: ReleaseFile, envId: string, status: ItemStatus): ReleaseItem[]
```

- [ ] **Step 1: Write the failing tests**

`packages/dsh-release-board/test/model.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import {
  EMPTY_FILE,
  addItem,
  archiveItem,
  createEnvironment,
  deleteEnvironment,
  listItems,
  parseReleaseFile,
  renameEnvironment,
  reopenItem,
  updateItem,
} from '../src/model.ts'

const now = '2026-08-17T00:00:00.000Z'
const later = '2026-08-17T01:00:00.000Z'

function withEnv() {
  const created = createEnvironment(EMPTY_FILE, { id: 'e1', name: '测试', now })
  expect(created.ok).toBe(true)
  if (!created.ok) throw new Error('unreachable')
  return created.value
}

describe('parseReleaseFile', () => {
  it('accepts EMPTY_FILE shape', () => {
    const parsed = parseReleaseFile({ version: 1, environments: [], items: [] })
    expect(parsed).toEqual({ ok: true, value: EMPTY_FILE })
  })

  it('rejects missing version', () => {
    const parsed = parseReleaseFile({})
    expect(parsed.ok).toBe(false)
  })

  it('rejects version other than 1', () => {
    const parsed = parseReleaseFile({ version: 2, environments: [], items: [] })
    expect(parsed.ok).toBe(false)
  })
})

describe('environments', () => {
  it('creates, rejects empty and duplicate names', () => {
    const a = createEnvironment(EMPTY_FILE, { id: 'e1', name: ' 测试 ', now })
    expect(a.ok).toBe(true)
    if (!a.ok) return
    expect(a.value.environments[0]?.name).toBe('测试')
    expect(createEnvironment(a.value, { id: 'e2', name: '   ', now }).ok).toBe(false)
    expect(createEnvironment(a.value, { id: 'e2', name: '测试', now }).ok).toBe(false)
  })

  it('renames and rejects unknown id', () => {
    const file = withEnv()
    const renamed = renameEnvironment(file, { id: 'e1', name: '生产' })
    expect(renamed.ok).toBe(true)
    if (!renamed.ok) return
    expect(renamed.value.environments[0]?.name).toBe('生产')
    expect(renameEnvironment(file, { id: 'missing', name: 'x' }).ok).toBe(false)
  })

  it('refuses delete while open items exist', () => {
    const file = withEnv()
    const added = addItem(file, {
      id: 'i1', now, envId: 'e1', type: 'other', title: '检查日志', other: { detail: '看 error.log' },
    })
    expect(added.ok).toBe(true)
    if (!added.ok) return
    const denied = deleteEnvironment(added.value, { id: 'e1' })
    expect(denied.ok).toBe(false)
  })

  it('deletes env and cascades archived items', () => {
    const file = withEnv()
    const added = addItem(file, {
      id: 'i1', now, envId: 'e1', type: 'other', title: '检查日志',
    })
    expect(added.ok).toBe(true)
    if (!added.ok) return
    const archived = archiveItem(added.value, { id: 'i1', now: later })
    expect(archived.ok).toBe(true)
    if (!archived.ok) return
    const deleted = deleteEnvironment(archived.value, { id: 'e1' })
    expect(deleted.ok).toBe(true)
    if (!deleted.ok) return
    expect(deleted.value.environments).toEqual([])
    expect(deleted.value.items).toEqual([])
  })
})

describe('items', () => {
  it('requires sql.statement, env.key, set value, other title', () => {
    const file = withEnv()
    expect(addItem(file, { id: 'i1', now, envId: 'e1', type: 'sql', title: '迁移' }).ok).toBe(false)
    expect(addItem(file, { id: 'i1', now, envId: 'e1', type: 'env', title: '开关', env: { key: '', action: 'set', value: '1' } }).ok).toBe(false)
    expect(addItem(file, { id: 'i1', now, envId: 'e1', type: 'env', title: '开关', env: { key: 'FLAG', action: 'set' } }).ok).toBe(false)
    expect(addItem(file, { id: 'i1', now, envId: 'e1', type: 'other', title: '  ' }).ok).toBe(false)
    const sql = addItem(file, { id: 'i1', now, envId: 'e1', type: 'sql', title: '迁移', sql: { statement: 'alter table t add c int' } })
    expect(sql.ok).toBe(true)
  })

  it('archives, lists, and reopens; archive twice keeps archivedAt', () => {
    const file = withEnv()
    const added = addItem(file, { id: 'i1', now, envId: 'e1', type: 'other', title: '检查日志' })
    expect(added.ok).toBe(true)
    if (!added.ok) return
    const once = archiveItem(added.value, { id: 'i1', now: later })
    expect(once.ok).toBe(true)
    if (!once.ok) return
    expect(once.value.items[0]?.status).toBe('archived')
    expect(once.value.items[0]?.archivedAt).toBe(later)
    const twice = archiveItem(once.value, { id: 'i1', now: '2026-08-17T02:00:00.000Z' })
    expect(twice.ok).toBe(true)
    if (!twice.ok) return
    expect(twice.value.items[0]?.archivedAt).toBe(later)
    expect(listItems(twice.value, 'e1', 'open')).toEqual([])
    expect(listItems(twice.value, 'e1', 'archived')).toHaveLength(1)
    const reopened = reopenItem(twice.value, { id: 'i1', now: '2026-08-17T03:00:00.000Z' })
    expect(reopened.ok).toBe(true)
    if (!reopened.ok) return
    expect(reopened.value.items[0]?.status).toBe('open')
    expect(reopened.value.items[0]?.archivedAt).toBeUndefined()
  })

  it('update cannot change type or envId and rejects unknown item', () => {
    const file = withEnv()
    const added = addItem(file, {
      id: 'i1', now, envId: 'e1', type: 'sql', title: '迁移', sql: { statement: 'select 1' },
    })
    expect(added.ok).toBe(true)
    if (!added.ok) return
    const updated = updateItem(added.value, { id: 'i1', now: later, title: '迁移2', note: '已在测试库跑过' })
    expect(updated.ok).toBe(true)
    if (!updated.ok) return
    expect(updated.value.items[0]?.title).toBe('迁移2')
    expect(updated.value.items[0]?.type).toBe('sql')
    expect(updated.value.items[0]?.envId).toBe('e1')
    expect(updateItem(added.value, { id: 'missing', now: later, title: 'x' }).ok).toBe(false)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd packages/dsh-release-board && pnpm test test/model.test.ts
```

Expected: FAIL with `Cannot find module '../src/model.ts'` or similar.

- [ ] **Step 3: Write types + model**

`packages/dsh-release-board/src/types.ts`:

```ts
export type ItemType = 'sql' | 'env' | 'other'
export type ItemStatus = 'open' | 'archived'
export type EnvAction = 'set' | 'unset'

export interface Environment {
  id: string
  name: string
  createdAt: string
}

export interface ReleaseItem {
  id: string
  envId: string
  type: ItemType
  title: string
  status: ItemStatus
  createdAt: string
  updatedAt: string
  archivedAt?: string
  note?: string
  sql?: { statement: string; database?: string }
  env?: { key: string; value?: string; action: EnvAction }
  other?: { detail?: string }
}

export interface ReleaseFile {
  version: 1
  environments: Environment[]
  items: ReleaseItem[]
}

export type ModelResult<T> = { ok: true; value: T } | { ok: false; error: string }
```

`packages/dsh-release-board/src/model.ts` — implement every exported function from the Interfaces block:

- `EMPTY_FILE = { version: 1, environments: [], items: [] }`
- `trimName(value)` = `value.trim()`; empty after trim → error `名称不能为空` / `标题不能为空`
- `createEnvironment`: reject duplicate names (case-sensitive, compare trimmed). Push `{ id, name: trimmed, createdAt: now }`.
- `renameEnvironment`: unknown id → `环境不存在`; same uniqueness rule.
- `deleteEnvironment`: unknown id → `环境不存在`; if any `item.envId === id && item.status === 'open'` → `还有未完成事项，不能删除环境`; otherwise drop the env and **all** items with that `envId`.
- `addItem`: unknown `envId` → `环境不存在`. Validate by type:
  - `sql`: `statement` trimmed non-empty
  - `env`: `key` trimmed non-empty; `action` default `set`; if `set`, `value` must be `typeof === 'string'` (empty string allowed); if `unset`, value optional
  - `other`: title only required
- `updateItem`: unknown id → `事项不存在`. May change `title`, `note`, and fields of the **current** type only. Ignore/reject attempts to supply the other type's payload (`error: '不能修改事项类型或环境'` if `sql` is provided on a non-sql item, same for env/other). Do not accept `type` or `envId` fields.
- `archiveItem` / `reopenItem`: unknown id → `事项不存在`. Already in target state → return the same file unchanged (do not bump `updatedAt` / `archivedAt`). On real archive set `status:'archived'`, `archivedAt: now`, `updatedAt: now`. On real reopen set `status:'open'`, delete `archivedAt`, `updatedAt: now`.
- `listItems`: filter `envId` + `status`; `open` sort `createdAt` ascending; `archived` sort `archivedAt` descending (missing `archivedAt` last).
- `parseReleaseFile`: require `version === 1`, `environments` and `items` arrays; each env has string `id`/`name`/`createdAt`; each item has required strings and a valid `type`/`status`. Extra unknown keys may be dropped. Any mismatch → `{ ok:false, error: '发布单文件损坏或版本不支持，请先备份再处理' }`.

Return new file objects (do not mutate the input).

- [ ] **Step 4: Run tests — PASS**

```bash
cd packages/dsh-release-board && pnpm test test/model.test.ts
```

Expected: PASS, all cases green.

- [ ] **Step 5: Commit**

```bash
git add packages/dsh-release-board/src/types.ts packages/dsh-release-board/src/model.ts packages/dsh-release-board/test/model.test.ts
git commit -m "feat: add release-board model mutations"
```

---

### Task 3: paths + store

**Files:**
- Create: `packages/dsh-release-board/src/paths.ts`
- Create: `packages/dsh-release-board/src/store.ts`
- Test: `packages/dsh-release-board/test/paths.test.ts`
- Test: `packages/dsh-release-board/test/store.test.ts`

**Interfaces:**
- Consumes: `parseReleaseFile`, `EMPTY_FILE`, `ReleaseFile`, `ModelResult`
- Produces:

```ts
export const PLUGIN_PATH = '/plugins/dsh-release-board'
export const DEFAULT_RELATIVE = '.dsh/release-board.json'
export function resolveStorePath(input: { storePath?: string; workspaceCwd?: string }): ModelResult<string>

export interface StoreIo {
  readFile(path: string): Promise<string>
  writeFile(path: string, data: string, mode: number): Promise<void>
  mkdir(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  chmod(path: string, mode: number): Promise<void>
}
export class ReleaseStore {
  constructor(io: StoreIo)
  load(path: string): Promise<ModelResult<ReleaseFile>>
  save(path: string, file: ReleaseFile): Promise<ModelResult<void>>
}
```

- [ ] **Step 1: Write failing path + store tests**

`packages/dsh-release-board/test/paths.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { resolveStorePath } from '../src/paths.ts'

describe('resolveStorePath', () => {
  it('uses configured absolute storePath', () => {
    expect(resolveStorePath({ storePath: '/tmp/shared.json', workspaceCwd: '/proj' }))
      .toEqual({ ok: true, value: '/tmp/shared.json' })
  })

  it('rejects relative storePath', () => {
    const result = resolveStorePath({ storePath: 'rel.json' })
    expect(result.ok).toBe(false)
  })

  it('joins workspace default', () => {
    expect(resolveStorePath({ workspaceCwd: '/proj' }))
      .toEqual({ ok: true, value: '/proj/.dsh/release-board.json' })
  })

  it('errors when neither is usable', () => {
    const result = resolveStorePath({})
    expect(result.ok).toBe(false)
  })
})
```

`packages/dsh-release-board/test/store.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { EMPTY_FILE } from '../src/model.ts'
import { ReleaseStore, type StoreIo } from '../src/store.ts'

function memoryIo(initial?: Record<string, string>): StoreIo & { files: Record<string, string>; modes: Record<string, number> } {
  const files = { ...(initial ?? {}) }
  const modes: Record<string, number> = {}
  return {
    files,
    modes,
    async readFile(path) {
      if (!(path in files)) {
        const err = new Error('ENOENT') as NodeJS.ErrnoException
        err.code = 'ENOENT'
        throw err
      }
      return files[path]!
    },
    async writeFile(path, data, mode) {
      files[path] = data
      modes[path] = mode
    },
    async mkdir() {},
    async rename(from, to) {
      files[to] = files[from]!
      delete files[from]
      modes[to] = modes[from]!
      delete modes[from]
    },
    async chmod(path, mode) {
      modes[path] = mode
    },
  }
}

describe('ReleaseStore', () => {
  it('missing or empty file is empty store', async () => {
    const io = memoryIo()
    const store = new ReleaseStore(io)
    expect(await store.load('/x.json')).toEqual({ ok: true, value: EMPTY_FILE })
    io.files['/x.json'] = '   '
    expect(await store.load('/x.json')).toEqual({ ok: true, value: EMPTY_FILE })
  })

  it('rejects corrupt JSON and does not save over it', async () => {
    const io = memoryIo({ '/x.json': '{' })
    const store = new ReleaseStore(io)
    const loaded = await store.load('/x.json')
    expect(loaded.ok).toBe(false)
  })

  it('saves with mode 0o600 via temp rename', async () => {
    const io = memoryIo()
    const store = new ReleaseStore(io)
    const saved = await store.save('/proj/.dsh/release-board.json', EMPTY_FILE)
    expect(saved.ok).toBe(true)
    expect(io.files['/proj/.dsh/release-board.json']).toContain('"version": 1')
    expect(io.modes['/proj/.dsh/release-board.json']).toBe(0o600)
  })
})
```

- [ ] **Step 2: Run** `pnpm test test/paths.test.ts test/store.test.ts` — FAIL (modules missing).

- [ ] **Step 3: Implement**

`src/paths.ts`:

- `PLUGIN_PATH = '/plugins/dsh-release-board'`
- `DEFAULT_RELATIVE = '.dsh/release-board.json'`
- If `storePath` is a non-empty string after trim: `path.isAbsolute` else `{ ok:false, error: 'storePath 必须是绝对路径' }`
- Else if `workspaceCwd` non-empty: `path.join(workspaceCwd, DEFAULT_RELATIVE)`
- Else `{ ok:false, error: '当前会话没有工作区，请先打开项目或配置 storePath' }`

`src/store.ts`:

- `load`: ENOENT → `EMPTY_FILE`. Read text; if trim empty → `EMPTY_FILE`. `JSON.parse` failure or `parseReleaseFile` failure → `{ ok:false, error: '发布单文件损坏或版本不支持，请先备份再处理' }`.
- `save`: `mkdir` parent dir (`path.dirname`). Write `${JSON.stringify(file, null, 2)}\n` to `${path}.${process.pid}.tmp` with mode `0o600`, `chmod` 0o600, `rename` over the target. Any throw → `{ ok:false, error: '写入发布单失败' }`. Do not log file contents.

- [ ] **Step 4: Run tests — PASS**

```bash
cd packages/dsh-release-board && pnpm test test/paths.test.ts test/store.test.ts test/model.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/dsh-release-board/src/paths.ts packages/dsh-release-board/src/store.ts packages/dsh-release-board/test/paths.test.ts packages/dsh-release-board/test/store.test.ts
git commit -m "feat: persist release-board JSON atomically"
```

---

### Task 4: agent tools

**Files:**
- Create: `packages/dsh-release-board/src/tools.ts`
- Test: `packages/dsh-release-board/test/tools.test.ts`

**Interfaces:**
- Consumes: `ReleaseStore`, `resolveStorePath`, model functions, `defineTool` from `@deepseek-ai/dsh-tools`
- Produces: `createTools(deps): ToolDefinition[]` in order: envs, items, add, update, done, reopen

```ts
export interface ToolDeps {
  store: ReleaseStore
  configuredStorePath?: string
  now: () => string
  id: () => string
  cwdOf: (exec: { agent?: { session: { header: { cwd?: string } } } }) => string | undefined
}
export function createTools(deps: ToolDeps): ToolDefinition[]
```

Default `cwdOf` = `exec => exec.agent?.session.header.cwd`.

Each tool returns `{ ok: true, ...payload } | { ok: false, error: string }` (never throw for business errors).

`render` is text only. For env items print `key` + `action`, never `value`.

Tool descriptions must include: 本插件不执行 SQL、不改远程环境变量；先 release_items，用 bash 或 SSH 执行，失败把原因写入 note 且不要 release_done，成功再归档。

- [ ] **Step 1: Write failing tool tests** that call `execute` against a memory store.

Cover:

1. `release_envs` with no op lists empty; `op=create name=测试` then list shows it.
2. `release_add` sql without statement → `ok:false`.
3. `release_add` other + `release_items` returns the open item; `release_done` then `release_items status=archived` has it; `release_reopen` brings it back.
4. `release_update` writes `note` and does not include env value in `output.render` text when type is env.
5. Missing cwd and no configured storePath → `ok:false` mentioning 工作区.

`execute` args:

```ts
release_envs({ op?: 'create' | 'rename' | 'delete'; id?: string; name?: string })
release_items({ envId: string; status?: 'open' | 'archived' })
release_add({ envId: string; type: 'sql'|'env'|'other'; title: string; statement?: string; database?: string; key?: string; value?: string; action?: 'set'|'unset'; detail?: string; note?: string })
release_update({ id: string; title?: string; note?: string; statement?: string; database?: string; key?: string; value?: string; action?: 'set'|'unset'; detail?: string })
release_done({ id: string })
release_reopen({ id: string })
```

Use a fake exec `{ signal: new AbortController().signal, agent: { session: { header: { cwd: '/proj' } } } }` (cast as needed). `defineTool` `execute` second arg is enough if you pass that object.

- [ ] **Step 2: Run** `pnpm test test/tools.test.ts` — FAIL.

- [ ] **Step 3: Implement `createTools`**

Shared helper `async function withFile(deps, exec, mutate?)`: resolve path from `configuredStorePath` or `cwdOf(exec)`; `load`; if mutate, apply model, `save`, return new file; else return file.

`release_envs`: no `op` → `{ ok:true, environments }` (no items). create/rename/delete map to model functions.

`release_items`: `{ ok:true, items: listItems(...) }`.

`release_add`: map type-specific fields into `addItem`.

`release_update`: map optional fields into `updateItem` for the item's current type only.

`release_done` / `release_reopen`: archive / reopen.

Output schema is a closed object `{ type:'object', additionalProperties:false, properties:{ ok:{type:'boolean'}, error:{type:'string'}, environments:{type:'array'}, items:{type:'array'}, file:{type:'object'} } }` — or simpler: `{ ok, error?, environments?, items? }` with `additionalProperties: true` on the implicit root via defineTool parameters + `output.schema` as:

```ts
output: {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      error: { type: 'string' },
      environments: { type: 'array', items: { type: 'object', additionalProperties: true } },
      items: { type: 'array', items: { type: 'object', additionalProperties: true } },
    },
    required: ['ok'],
  },
  render(_args, value) { /* text; redact env.value */ },
}
```

When rendering an item of type `env`, clone without `value`.

- [ ] **Step 4: Run tests — PASS**

```bash
cd packages/dsh-release-board && pnpm test test/tools.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/dsh-release-board/src/tools.ts packages/dsh-release-board/test/tools.test.ts
git commit -m "feat: register release_* agent tools"
```

---

### Task 5: HTTP trust + routes

**Files:**
- Create: `packages/dsh-release-board/src/http.ts`
- Create: `packages/dsh-release-board/src/routes.ts`
- Test: `packages/dsh-release-board/test/http.test.ts`

**Interfaces:**
- Consumes: `ReleaseStore`, model, `resolveStorePath`, `PLUGIN_PATH`
- Produces: `trustedRequest(req)`, `registerReleaseRoutes(ctx, deps): () => void`

```ts
export interface RouteDeps {
  store: ReleaseStore
  configuredStorePath?: string
  now: () => string
  id: () => string
}
```

Workspace comes from header `x-dsh-workspace` (absolute path). Same `resolveStorePath({ storePath: configuredStorePath, workspaceCwd: header })`.

Register **one** prefix route `kind:'prefix', path: PLUGIN_PATH`. Dispatch:

| method | pathname after PLUGIN_PATH | action |
|--------|----------------------------|--------|
| GET | `/snapshot` | load + `{ storePath, file }` |
| POST | `/envs` | body `{ name }` create |
| PATCH | `/envs/:id` | body `{ name }` rename |
| DELETE | `/envs/:id` | delete |
| POST | `/items` | create item (same fields as `release_add`) |
| PATCH | `/items/:id` | update |
| POST | `/items/:id/archive` | archive |
| POST | `/items/:id/reopen` | reopen |

405 on wrong method, 403 if `!trustedRequest`, 400 bad JSON, 4xx `{ error }` from model, 200 `{ storePath, file }` on success.

Copy `trustedRequest` verbatim from root `src/http.ts` (loopback + reject `sec-fetch-site: cross-site` + Origin host matches Host).

- [ ] **Step 1: Write failing tests for `trustedRequest`** (same cases as grok-usage `test/http.test.ts` if present: 127.0.0.1 ok, remote IP denied, cross-site denied, origin mismatch denied). Plus one dispatcher unit test: build a fake `IncomingMessage`/`ServerResponse` **or** extract `handleReleaseRequest(req, body, deps)` and test that function directly — prefer extracting `export async function handleReleaseRequest(input: { method: string; pathname: string; workspace?: string; body?: unknown }, deps): Promise<{ status: number; value: unknown }>` so tests do not need a real HTTP server.

Cover: snapshot empty file; create env; reject delete with open item; archive.

- [ ] **Step 2: Run** `pnpm test test/http.test.ts` — FAIL.

- [ ] **Step 3: Implement `http.ts` + `routes.ts`** using `handleReleaseRequest` internally. `registerReleaseRoutes` reads url/method/headers/body, checks trust, calls handle, writes JSON with `content-type: application/json; charset=utf-8`, `cache-control: no-store`, `x-content-type-options: nosniff`.

Do not log `body` when it may contain env values.

- [ ] **Step 4: Run** `pnpm test` — PASS (all existing tests).

- [ ] **Step 5: Commit**

```bash
git add packages/dsh-release-board/src/http.ts packages/dsh-release-board/src/routes.ts packages/dsh-release-board/test/http.test.ts
git commit -m "feat: expose loopback release-board HTTP API"
```

---

### Task 6: Host apply + docs

**Files:**
- Create: `packages/dsh-release-board/src/index.ts`
- Create: `packages/dsh-release-board/README.md`
- Create: `packages/dsh-release-board/README.zh.md`

**Interfaces:**
- Consumes: store, routes, tools, `ctx.webServer`, `ctx.tools`, `ctx.systemPrompt`
- Produces: Host plugin `name = 'release-board'`

```ts
export const name = 'release-board'
export const inject = ['webServer', 'tools', 'systemPrompt']
export interface Config { enabled?: boolean; storePath?: string; announceToAgent?: boolean }
export const Config: z<Config>
export function apply(ctx: Context, config?: Config): void
```

```ts
export const RELEASE_GUIDANCE = '本机已安装 dsh-release-board 插件（环境发布单）：侧边栏「发布单」入口。按环境维护待办池，事项分 SQL / 环境变量 / 其他。当前会话工具 release_envs / release_items / release_add / release_update / release_done / release_reopen。本插件不执行 SQL、不改远程环境变量；先列出待办，用 bash 或 SSH 执行，失败把原因写入 note 且不要归档，成功再 release_done。人也可在侧边栏勾选。数据默认 <工作区>/.dsh/release-board.json，可配 storePath 共用。用户提到「发布单 / 环境发布 / 发布 SQL / 环境变量变更」时即指本插件。'
```

`apply`:

- `enabled === false` → return.
- Real `ReleaseStore` using `node:fs/promises` (`readFile`, `writeFile`, `mkdir({recursive:true})`, `rename`, `chmod`).
- `ctx.effect(() => registerReleaseRoutes(ctx, deps), 'dsh-release-board: routes')`
- For each tool from `createTools`, `ctx.tools.register(tool)` inside `ctx.effect`.
- If `announceToAgent` (default true), `ctx.systemPrompt.section({ name: 'plugin:dsh-release-board', order: 160, text: RELEASE_GUIDANCE })`.
- Config: `enabled` default true, `storePath` optional string, `announceToAgent` default true.

README.zh.md must include:

```sh
cd packages/dsh-release-board
pnpm install && pnpm test && pnpm build
dsh plugin --profile web add link:$(pwd)
# 重启 dsh web
```

And the success checks from the spec (sidebar entry, three item types, archive/reopen, agent tools, workspace vs storePath). README.md is a shorter English twin. Limits: plaintext env values, last-write-wins, Web only, no execution.

- [ ] **Step 1: Write `src/index.ts` and both READMEs** (no new unit tests; Host apply is smoke-only per spec).
- [ ] **Step 2: Run** `pnpm test && pnpm typecheck` from `packages/dsh-release-board`. Expected: tests PASS; typecheck may fail until client exists — if it fails only on missing `src/client/index.ts`, add a temporary empty client in the next task, not a stub export here. To keep this task typecheck-clean, create `src/client/index.ts` with:

```ts
export const name = 'dsh-release-board-client'
export function apply(): void {}
```

and replace it in Task 7.

- [ ] **Step 3: Commit**

```bash
git add packages/dsh-release-board/src/index.ts packages/dsh-release-board/src/client/index.ts packages/dsh-release-board/README.md packages/dsh-release-board/README.zh.md
git commit -m "feat: wire release-board host plugin"
```

---

### Task 7: Client sidebar + view

**Files:**
- Replace: `packages/dsh-release-board/src/client/index.ts`
- Create: `packages/dsh-release-board/src/client/api.ts`
- Create: `packages/dsh-release-board/src/client/styles.ts`
- Create: `packages/dsh-release-board/src/client/sidebar-entry.ts`
- Create: `packages/dsh-release-board/src/client/view-mount.tsx`
- Create: `packages/dsh-release-board/src/client/App.tsx`
- Create: `packages/dsh-release-board/src/client/forms.tsx`

**Interfaces:**
- Consumes: HTTP API, `ctx.sessions.list` for current cwd
- Produces: sidebar entry labeled `发布单`; center overlay when open

Follow `@linxin666/dsh-client-ui-task-board` injection, but keep this package self-contained (copy the pattern, do not import that package).

Constants:

- Entry: `data-dsh-release-board-entry`
- View: `data-dsh-release-board-view`
- Active: `data-dsh-release-board-active` on `<html>`
- Event: `dsh-panel-activate` with `detail: 'release-board'`
- On open: remove `data-dsh-taskboard-active` and `data-dsh-ssh-active`, dispatch the event
- On hearing `taskboard` or `ssh`: close this panel
- Place the entry **after** `[data-dsh-taskboard-entry], [data-dsh-ssh-entry]` so we do not reorder the existing family

`api.ts`: every request sends `x-dsh-workspace` when cwd is known. Functions: `fetchSnapshot`, `createEnv`, `renameEnv`, `deleteEnv`, `createItem`, `updateItem`, `archiveItem`, `reopenItem`. Use `credentials:'same-origin'`.

`styles.ts`: `ensureCss()` injects a `<style data-plugin-css="dsh-release-board">` using `--dsw-*` tokens (same family as grok-usage badge). Layout: full overlay `position:absolute; inset:0; z-index:60`; left env list 200px; main list; history `<details open>`.

`App.tsx`:

- Read cwd from a `getWorkspace: () => string | undefined` prop (wired in `index.ts` from `sessions.list` current row `cwd`).
- No workspace → Chinese explanation, no editors.
- Else load snapshot. Show env list + 新建. Selected env's open items grouped 三类. Checkbox archives. History section lists archived with 反开.
- Forms from `forms.tsx`: type switcher; SQL textarea + optional database; env key/value + set|unset; other detail. Title required.

`index.ts`:

```ts
export const name = 'dsh-release-board-client'
export const inject = ['sessions']
export function apply(ctx: ClientContext): void {
  ctx.effect(() => {
    try {
      const getWorkspace = () => {
        const snap = ctx.sessions.list.getSnapshot()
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
```

Never throw out of `apply`. Client does not poll; refresh after each write using the response snapshot; add a 刷新 button that GET `/snapshot`.

`view-mount.tsx` uses `react-dom/client` `createRoot` like task-board (this package may import `react-dom/client`; add it to neverBundle already).

- [ ] **Step 1: Implement the client files listed above.** No browser E2E. Optional tiny test is not required.
- [ ] **Step 2: Run** `pnpm test && pnpm typecheck && pnpm build` in `packages/dsh-release-board`. Expected: tests PASS, typecheck PASS, `lib/index.js` + `lib/client.js` exist.
- [ ] **Step 3: Commit**

```bash
git add packages/dsh-release-board/src/client
git commit -m "feat: add release-board sidebar UI"
```

- [ ] **Step 4: Manual install check** (do not claim done without it)

```bash
cd packages/dsh-release-board
dsh plugin --profile web add link:$(pwd)
# restart dsh web
```

Confirm: sidebar shows 发布单; can create an env and one item of each type; checkbox archives; agent in a project session can `release_items`.

---

## Self-review

1. Spec coverage: model/paths/store/tools/HTTP/host/client/install/security/error table all have a task. Non-goals (no SQL exec, no task-board, no OT) are constraints, not tasks.
2. Placeholders: none. Slot id is resolved as DOM injection (the only workable seat).
3. Types: `ReleaseFile` / `ModelResult` / `ReleaseStore` / `ToolDeps` / `RouteDeps` names are stable across tasks.
