# Codex Usage Plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship installable `dsh-codex-usage` that shows the tighter Codex/ChatGPT subscription window beside the model picker, without changing `dsh-grok-usage`.

**Architecture:** New package under `dsh-codex-usage/`. Host reads `~/.codex/auth.json`, GETs `https://chatgpt.com/backend-api/wham/usage` with the ChatGPT access token, caches 5 minutes, refreshes on turn idle. Client registers `conversation.input.right` id `dsh-codex-usage`.

**Tech Stack:** TypeScript ESM, vitest, tsdown, React 18, schemastery, same DSH client/host packages as Grok (`0.1.0-rc.6`).

## Global Constraints

- Do not modify root `dsh-grok-usage` source, version, or `cordis.patch.yml`.
- Package name is `dsh-codex-usage`; routes live under `/plugins/dsh-codex-usage`.
- Client snapshot is leaf JSON only — never send tokens or raw `auth.json`.
- Routes accept loopback only, reject `sec-fetch-site: cross-site`, Origin host must match Host.
- Written `auth.json` mode is `0600`.
- Badge copy is `Codex {n}% · {倒计时}`; login button is `登录 Codex`.
- Primary window = highest `percent` among `rate_limit.primary_window` and `rate_limit.secondary_window`.
- Usage URL is `https://chatgpt.com/backend-api/wham/usage`.

---

## File map

All new files under `dsh-codex-usage/`:

- Scaffold: `package.json`, `cordis.patch.yml`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `tsdown.config.ts`, `.gitignore`, `README.md`, `README.zh.md`
- Source: `src/types.ts`, `src/parse.ts`, `src/pick.ts`, `src/format.ts`, `src/http.ts`, `src/auth.ts`, `src/billing.ts`, `src/login.ts`, `src/store.ts`, `src/paths.ts`, `src/routes.ts`, `src/turn.ts`, `src/index.ts`
- Client: `src/client/api.ts`, `src/client/styles.ts`, `src/client/Badge.tsx`, `src/client/index.ts`
- Tests: `test/parse.test.ts`, `test/pick.test.ts`, `test/format.test.ts`, `test/http.test.ts`, `test/auth.test.ts`, `test/billing.test.ts`, `test/login.test.ts`, `test/store.test.ts`, `test/turn.test.ts`, `test/client-bundle.test.ts`

### Task 1: Scaffold

- [ ] Create the package files mirroring root Grok scaffold, with names/paths/ModuleLoader id `dsh-codex-usage`, client CJS banner/footer.
- [ ] `pnpm install` inside `dsh-codex-usage/`.

### Task 2: parse + pick

`parseUsage(body, nowIso)` reads `plan_type`, `email`, `rate_limit.primary_window` / `secondary_window` (`used_percent`, `limit_window_seconds`, `reset_at` unix seconds).

Window label: 18000–21600s → `5小时窗`; 86000–90000 → `日额度`; 600000–620000 → `周额度`; 2500000–2800000 → `月额度`; else `额度窗口`.

`pickPrimary(windows)` returns the window with max `percent`; tie-break nearer `resetsAt`, then list order.

- [ ] Failing tests for weekly 87% fixture (live shape), missing windows → unavailable, pick tighter of 5h vs weekly.
- [ ] Implement `src/types.ts`, `src/parse.ts`, `src/pick.ts`.
- [ ] Tests pass.

### Task 3: format / http / turn

Same as Grok: `badgeTone`, `formatCountdown`, `formatBadgeLabel` prefix `Codex`. `trustedRequest`. `didTurnIdle`.

### Task 4: auth / billing / login / store

Auth file: `tokens.access_token`, `tokens.refresh_token`, `tokens.account_id`, `last_refresh`. Refresh via ChatGPT/OpenAI OIDC token endpoint with `grant_type=refresh_token`. `tokenNeedsRefresh` uses `last_refresh` + 7d default lifetime if no `expires_at`, or explicit expiry if present.

Billing: GET usage URL with `Authorization: Bearer` and `ChatGPT-Account-ID` when account_id exists. 401/403 → `expired`.

Login: `codex login` spawn, 10 minute timeout.

Store: TTL cache, proactive token refresh, 401 retry, keep last ok on network error, logging-in overlay.

### Task 5: Host + Client + install

Host: routes, 5 min poll, `agent/status idle` refresh.

Client: badge + popover listing all windows; `running → idle` forces refresh; `id: dsh-codex-usage`, `order: 20`.

- [ ] `pnpm test` / `pnpm build` in `dsh-codex-usage/`.
- [ ] `dsh plugin --profile web add link:<abs>/dsh-codex-usage`.
- [ ] Do not change root Grok package.

### Live fixture (for tests)

```json
{
  "plan_type": "pro",
  "email": "user@example.com",
  "rate_limit": {
    "primary_window": {
      "used_percent": 87,
      "limit_window_seconds": 604800,
      "reset_at": 1787196744
    },
    "secondary_window": null
  }
}
```
