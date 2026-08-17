# Grok Usage Plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship installable `dsh-grok-usage` that shows SuperGrok subscription percent + reset countdown next to the DSH model picker, with a browser OAuth login button.

**Architecture:** Host reads `~/.grok/auth.json`, refreshes the OIDC token when billing returns 401/403, fetches `https://cli-chat-proxy.grok.com/v1/billing?format=credits`, caches for 5 minutes, and exposes loopback JSON routes. Client registers an additive `conversation.input.right` badge. Login is `grok login --oauth` (CLI opens the system browser).

**Tech Stack:** TypeScript ESM, vitest, tsdown, React 18 (client), schemastery, `@deepseek-ai/dsh-host-webserver`, `@deepseek-ai/dsh-client-runtime`.

## Global Constraints

- Package name is `dsh-grok-usage`; routes live under `/plugins/dsh-grok-usage`.
- Client snapshot is leaf JSON only — never send tokens or raw `auth.json`.
- Routes accept loopback only, reject `sec-fetch-site: cross-site`, require Origin host to match Host header.
- Written `auth.json` mode is `0600`.
- No agent tools, no settings page, no grok.com cookies, no model-route registration.
- Badge seat is `conversation.input.right` with `id: 'dsh-grok-usage'`.
- Copy is Chinese as specified in the design spec.

---

## File map

- Create: `package.json`, `cordis.patch.yml`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `tsdown.config.ts`, `.gitignore`, `README.md`, `README.zh.md`
- Create: `src/types.ts`, `src/parse.ts`, `src/format.ts`, `src/http.ts`, `src/auth.ts`, `src/billing.ts`, `src/login.ts`, `src/store.ts`, `src/routes.ts`, `src/index.ts`
- Create: `src/client/index.ts`, `src/client/api.ts`, `src/client/Badge.tsx`, `src/client/styles.ts`
- Create: `test/parse.test.ts`, `test/format.test.ts`, `test/http.test.ts`, `test/auth.test.ts`, `test/billing.test.ts`, `test/login.test.ts`, `test/store.test.ts`

### Task 1: Scaffold

**Files:**
- Create: `package.json`, `cordis.patch.yml`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `tsdown.config.ts`, `.gitignore`

- [ ] **Step 1: Write scaffold files** (config; no production behavior yet)

`package.json` name `dsh-grok-usage`, `type: module`, exports `.` and `./client`, `dsh.bundle.patch` + `dsh.client.platform: web` injecting `@deepseek-ai/dsh-client-runtime` and `@deepseek-ai/dsh-client-ui-conversation`. Scripts: `build` (`tsc -p tsconfig.build.json && tsdown`), `test` (`vitest run`).

`cordis.patch.yml`:

```yaml
- insert:
    - id: grok-usage
      name: dsh-grok-usage
```

- [ ] **Step 2: Commit**

```bash
git add package.json cordis.patch.yml tsconfig.json tsconfig.build.json vitest.config.ts tsdown.config.ts .gitignore
git commit -m "chore: scaffold dsh-grok-usage package"
```

### Task 2: parse.ts

**Files:**
- Create: `src/types.ts`, `src/parse.ts`
- Test: `test/parse.test.ts`

**Interfaces:**
- Produces: `UsageStatus`, `UsageSnapshot`, `emptySnapshot(status, message)`, `parseBilling(body, nowIso)`, `isTeamPrincipal(entry)`

- [ ] **Step 1: Write failing tests** in `test/parse.test.ts` covering creditUsagePercent, used/limit, zero usage with period, bad JSON, team principal.
- [ ] **Step 2: Run** `pnpm test test/parse.test.ts` — FAIL (module missing).
- [ ] **Step 3: Implement `src/types.ts` + `src/parse.ts`**.
- [ ] **Step 4: Run tests — PASS**.
- [ ] **Step 5: Commit** `feat: parse SuperGrok billing snapshot`

### Task 3: format.ts

**Files:**
- Create: `src/format.ts`
- Test: `test/format.test.ts`

**Interfaces:**
- Produces: `badgeTone(percent): 'normal' | 'warn' | 'danger'`, `formatCountdown(resetsAt, now): string`, `formatBadgeLabel(snapshot, now): string`, `detectCycle(startIso, endIso): 'weekly' | 'monthly' | 'unknown'`

- [ ] **Step 1–5:** TDD countdown (`Mm后重置` / `Nh后重置` / `N天后重置`), tones, badge labels for ok / logged-out / logging-in / unavailable.

### Task 4: http guard + auth + billing + login + store

**Files:**
- Create: `src/http.ts`, `src/auth.ts`, `src/billing.ts`, `src/login.ts`, `src/store.ts`
- Test: `test/http.test.ts`, `test/auth.test.ts`, `test/billing.test.ts`, `test/login.test.ts`, `test/store.test.ts`

**Interfaces:**
- `trustedRequest(req): boolean`
- `readGrokAuth(fs, path)`, `refreshGrokAuth(entry, fetch, write)`
- `fetchBilling(token, fetch): UsageSnapshot`
- `GrokLoginRunner.start/cancel/isRunning` via injected spawn
- `UsageStore.getStatus / refresh / startLogin / cancelLogin` with TTL cache

- [ ] TDD each module with injected fs/fetch/spawn/clock.
- [ ] Commit per green module.

### Task 5: Host routes + apply

**Files:**
- Create: `src/routes.ts`, `src/index.ts`

- [ ] Register GET `/plugins/dsh-grok-usage/status`, POST `/refresh`, POST `/login`, POST `/login/cancel`.
- [ ] `inject: ['webServer']`, poll on `pollIntervalMs`, dispose on stop.
- [ ] Commit `feat: mount grok usage host routes`

### Task 6: Client badge

**Files:**
- Create: `src/client/api.ts`, `src/client/styles.ts`, `src/client/Badge.tsx`, `src/client/index.ts`

- [ ] Fetch same-origin JSON; register `conversation.input.right` id `dsh-grok-usage`.
- [ ] Popover: login / cancel / refresh per spec.
- [ ] Commit `feat: show grok usage badge beside model picker`

### Task 7: Docs, build, install

**Files:**
- Create: `README.md`, `README.zh.md`

- [ ] `pnpm test` all green; `pnpm build` emits `lib/index.js` + `lib/client.js`.
- [ ] `dsh plugin --profile web add link:$(pwd)` and verify badge against live billing.
- [ ] Commit `docs: add dsh-grok-usage install notes`
