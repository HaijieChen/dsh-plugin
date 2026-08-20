# Agent-Owned Bastion Target Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Make Agent-selected targets safe under streaming GateShell menus and eliminate user-facing machine selection.

**Architecture:** After the first menu row appears, `SessionHub` enters a target-aware settle loop over the complete PTY buffer. It selects only a unique target explicitly supplied by the Agent; sidebar `defaultTarget` is informational and never authorizes a connection. Otherwise it retains the live `awaiting-host` session and returns structured failure text to the Agent without any user host prompt.

**Tech Stack:** TypeScript, ssh2 PTY, Vitest, Cordis tool/system-prompt registration.

## Global Constraints

- The user only handles SMS MFA.
- The Agent determines the deployment target from Yunxiao pipeline or deployment host-group data.
- Never select an arbitrary or first menu row as fallback.
- Preserve MFA timeout, GateShell key pacing/activation, ready-session idle expiry, and resumable awaiting-host sessions.

---

### Task 1: Settle streaming menus before target decisions

**Files:**
- Modify: `packages/dsh-ssh-interact/src/session.ts`
- Test: `packages/dsh-ssh-interact/test/session.test.ts`
- Test: `packages/dsh-ssh-interact/test/fake-bastion.test.ts`

**Interfaces:**
- Consumes: `parseHostMenu(screen)`, `matchHostTarget(rows, target)`, `SessionIo.readSince(0)`.
- Produces: constructor option `menuSettleMs?: number`; private target-aware menu collection; `awaiting-host` errors `target is required`, `target not found: <target>`, or `target is ambiguous: <target>`.

- [x] **Step 1: Add failing streaming-target tests**

Add a SessionHub test whose IO first exposes rows 001–002, appends row 024 after a short delay, and appends a shell only after the row-024 GateShell sequence. Call `connect('b1', { target: '10.20.32.1' })` and assert:

```ts
expect(ask.hostCalls).toBe(0)
expect(writes).toEqual([':', '2', '4', '\r', '\r'])
expect(result.status).toBe('ready')
expect(result.target).toContain('app-test32.1')
```

Add tests for missing and unmatched targets:

```ts
expect(result.status).toBe('awaiting-host')
expect(result.error).toBe('target is required')
expect(writes).toEqual([])
expect(ask.hostCalls).toBe(0)
```

```ts
expect(result.error).toBe('target not found: 10.99.99.99')
expect(writes).toEqual([])
expect(ask.hostCalls).toBe(0)
```

- [x] **Step 2: Confirm RED**

Run:

```bash
cd packages/dsh-ssh-interact
pnpm vitest run test/session.test.ts
```

Expected: streaming target falls into `chooseHost`; no-target and unmatched-target tests observe user selection or unintended writes.

- [x] **Step 3: Implement the settle loop and safe failures**

Add `menuSettleMs` to `SessionHub` with a production default of 500 ms. After `waitForPrompt` returns `menu`, repeatedly read the complete screen until one of these conditions occurs:

```ts
if (hits.length === 1) return { screen, rows, hit: hits[0] }
if (rows.length > 0 && Date.now() - stableSince >= this.menuSettleMs) {
  return { screen, rows }
}
```

Reset `stableSince` whenever the complete buffer length changes; poll using `waitSliceMs`; honor the caller AbortSignal. Save all settled rows to `ConfigStore`.

Replace `ask.chooseHost(...)` with safe `awaiting-host` returns. Update `handshakeConsumed` to the settled screen length so a later `sshx_connect({ target })` resumes the same PTY cleanly.

- [x] **Step 4: Confirm GREEN**

Run:

```bash
cd packages/dsh-ssh-interact
pnpm vitest run test/session.test.ts test/fake-bastion.test.ts
```

Expected: all target ownership and real PTY tests pass; `hostCalls` remains zero.

### Task 2: Tell the Agent to resolve deployment targets first

**Files:**
- Modify: `packages/dsh-ssh-interact/src/index.ts`
- Modify: `packages/dsh-ssh-interact/src/tools.ts`
- Test: `packages/dsh-ssh-interact/test/tools.test.ts`

**Interfaces:**
- Produces: tool and system-prompt copy that states only SMS prompts are user-facing and deployment targets come from Yunxiao/project deployment context.

- [x] **Step 1: Add failing guidance assertions**

Assert `SSHX_GUIDANCE` and the `sshx_connect` description contain the behavioral contract:

```ts
expect(SSHX_GUIDANCE).toContain('云效流水线')
expect(SSHX_GUIDANCE).toContain('不要让用户选择资源机')
expect(connect.description).toContain('Only SMS')
```

- [x] **Step 2: Confirm RED**

Run:

```bash
cd packages/dsh-ssh-interact
pnpm vitest run test/tools.test.ts
```

Expected: assertions fail against the current host-menu/user-prompt wording.

- [x] **Step 3: Update guidance and tool description**

State that deployment tasks must resolve the target from Yunxiao pipeline/deployment host-group data and pass `target`; missing/unmatched targets return to the Agent; `sshx_connect` prompts the user only for SMS.

- [x] **Step 4: Run complete verification**

```bash
cd packages/dsh-ssh-interact
pnpm test
pnpm typecheck
pnpm build
```

Expected: all tests pass, TypeScript reports no errors, and host/client bundles build.

- [x] **Step 5: Reload and run the real royi-oa scenario**

Reload `com.dsh.web`, refresh the royi-oa page, query Yunxiao for the deployment host, and call `sshx_connect` with its IP. Verify only the SMS card appears and the resulting session target equals the pipeline host; run `hostname; whoami` and confirm the expected host/root account.

- [x] **Step 6: Commit and close tracking**

Commit the plan and implementation with explicit SSH-plugin paths. Append verification evidence to `TICKET-0066`, mark it done, and close parent Story/Epic when no child work remains.
