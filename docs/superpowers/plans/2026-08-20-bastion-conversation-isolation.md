# Bastion Conversation Isolation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep bastion configuration global while isolating MFA, locks, PTYs, session reuse, and runtime operations by DSH conversation.

**Architecture:** Use `exec.agent.id` on the Host and session-scoped Slot prop `sessionId` on the Client as one `ownerId`. Add owner checks to the singleton `SessionHub`; replace singleton GUI state with an owner-keyed manager; require owner on live HTTP requests.

**Tech Stack:** TypeScript, Cordis tools, DSH session-scoped Slots, ssh2 PTY, Vitest.

## Global Constraints

- Do not change the persisted `ConfigStore` schema.
- Configuration and learned assets remain global.
- Runtime tools fail closed without `exec.agent.id`.
- Cross-owner access must look like an unknown session, not disclose ownership.
- Preserve Agent-owned target selection, SMS-only user interaction, GateShell pacing, and 30-minute idle expiry.

---

### Task 1: Make SessionHub owner-aware

**Files:**
- Modify: `packages/dsh-ssh-interact/src/session.ts`
- Test: `packages/dsh-ssh-interact/test/session.test.ts`
- Test: `packages/dsh-ssh-interact/test/fake-bastion.test.ts`

**Interfaces:**

```ts
export type OwnerId = string
connect(ownerId: OwnerId, alias: string, options?): Promise<ConnectResult>
list(ownerId: OwnerId): SessionSummary[]
exec(ownerId: OwnerId, ref, command, timeoutMs?, signal?): Promise<ExecResult>
send(ownerId: OwnerId, ref, data, signal?): Promise<SendResult>
read(ownerId: OwnerId, ref, signal?): Promise<ReadResult>
close(ownerId: OwnerId, ref): number
```

`SessionRecord` gains `ownerId`. Private `findLive`, `resolveOne`, and `resolveMany` require owner. Lock keys combine owner and alias without exposing a parseable public identifier.

- [ ] **Step 1: Add failing owner isolation tests**

Add a deterministic IO factory keyed by owner. Verify two owners can start the same alias concurrently and receive distinct SSH session IDs:

```ts
const [a, b] = await Promise.all([
  hub.connect('owner-a', 'b1', { target: 'test-enapi' }),
  hub.connect('owner-b', 'b1', { target: 'other' }),
])
expect(a.ok).toBe(true)
expect(b.ok).toBe(true)
expect(a.sessionId).not.toBe(b.sessionId)
```

Verify same-owner reuse and cross-owner denial:

```ts
expect((await hub.connect('owner-a', 'b1')).sessionId).toBe(a.sessionId)
expect((await hub.exec('owner-b', { sessionId: a.sessionId }, 'whoami')).error).toMatch(/session not found/)
expect(hub.close('owner-b', { sessionId: a.sessionId })).toBe(0)
expect(hub.list('owner-b')).not.toContainEqual(expect.objectContaining({ sessionId: a.sessionId }))
```

Add a lock test where owner A is waiting for SMS while owner B starts the same alias successfully/in parallel; only a second owner-A connect is busy.

- [ ] **Step 2: Confirm RED**

```bash
cd packages/dsh-ssh-interact
pnpm vitest run test/session.test.ts
```

Expected: owner arguments are unsupported and alias locking/reuse remains global.

- [ ] **Step 3: Implement owner-aware records, lookups, and locks**

Thread `ownerId` through every public runtime method and all private state resolution. Keep SSH session IDs process-global. Use an internal lock helper such as:

```ts
private lockKey(ownerId: OwnerId, alias: string): string {
  return `${ownerId}\u0000${alias}`
}
```

Idle sweeping checks the composite lock for each record. `dispose()` still closes every owner.

- [ ] **Step 4: Update existing SessionHub/fake-bastion tests**

Give every test a fixed owner (`owner-a`) and preserve all previous assertions. Do not weaken MFA, abort, timeout, GateShell, or target tests.

- [ ] **Step 5: Confirm GREEN**

```bash
cd packages/dsh-ssh-interact
pnpm vitest run test/session.test.ts test/fake-bastion.test.ts
pnpm typecheck
```

Expected: existing behavior passes within one owner and new cross-owner tests pass.

### Task 2: Replace global GUI state with owner-scoped state

**Files:**
- Modify: `packages/dsh-ssh-interact/src/gui-connect.ts`
- Modify: `packages/dsh-ssh-interact/src/prompt-bridge.ts` only if a small ownership seam is required
- Create: `packages/dsh-ssh-interact/test/gui-connect.test.ts`

**Interfaces:**

```ts
snapshot(ownerId: OwnerId): LiveSnapshot
connect(ownerId: OwnerId, alias: string, options?): Promise<ConnectResult>
start(ownerId: OwnerId, alias: string, options?): LiveSnapshot
answer(ownerId: OwnerId, value: string): LiveSnapshot
close(ownerId: OwnerId): LiveSnapshot
```

Each owner state holds its own `PromptBridge`, `inflight`, `last`, and `alias`.

- [ ] **Step 1: Add failing two-owner MFA tests**

Use a SessionHub fake or injected connect function that calls each owner's AskUser. Start two owners, assert both snapshots contain independent SMS prompts, answer owner B first, and verify owner A remains pending.

Also assert closing owner B cancels/closes only B.

- [ ] **Step 2: Confirm RED**

```bash
cd packages/dsh-ssh-interact
pnpm vitest run test/gui-connect.test.ts
```

Expected: the singleton bridge/inflight prevents concurrent owner prompts.

- [ ] **Step 3: Implement the owner-state map**

Create owner state lazily. All accessors require owner and never fall back to another state. Clear one state on owner close. Provide `dispose()` to cancel every bridge; `SessionHub.dispose()` remains the PTY authority.

If idle pruning is added, use the existing 30-minute window and never prune an inflight or pending owner.

- [ ] **Step 4: Confirm GREEN**

```bash
cd packages/dsh-ssh-interact
pnpm vitest run test/gui-connect.test.ts test/prompt-bridge.test.ts
```

Expected: both MFA flows are independent and prompt cleanup remains correct.

### Task 3: Scope every runtime tool to exec.agent.id

**Files:**
- Modify: `packages/dsh-ssh-interact/src/tools.ts`
- Test: `packages/dsh-ssh-interact/test/tools.test.ts`

**Interfaces:**
- Configuration tools remain owner-free.
- Runtime tool executors derive `ownerId` from `exec.agent?.id`.
- Missing owner returns a structured failure containing `agent-owned session required`.

- [ ] **Step 1: Add failing tool ownership tests**

Update `runCtx(ownerId)` to provide `{ agent: { id: ownerId } }`. Add tests proving:

- owner A and B can both `sshx_connect` the same alias;
- `sshx_sessions` returns only the caller's sessions;
- owner B cannot exec or close owner A's SSH sessionId;
- connect/exec/send/read/sessions/close fail closed when `agent` is absent.

- [ ] **Step 2: Confirm RED**

```bash
cd packages/dsh-ssh-interact
pnpm vitest run test/tools.test.ts
```

Expected: current tools share sessions and accept contexts without Agent ownership.

- [ ] **Step 3: Thread owner through tool executors**

Use one small helper to validate `exec.agent?.id`; do not duplicate fallback strings. Pass owner to `GuiConnect` for connect and `SessionHub` for all other runtime calls. Keep `sshx_list` and `sshx_add` global.

Update tool descriptions to state session visibility is conversation-scoped.

- [ ] **Step 4: Confirm GREEN**

```bash
cd packages/dsh-ssh-interact
pnpm vitest run test/tools.test.ts
```

Expected: owner isolation and missing-owner failures pass.

### Task 4: Scope live HTTP and Client UI by Slot sessionId

**Files:**
- Modify: `packages/dsh-ssh-interact/src/routes.ts`
- Modify: `packages/dsh-ssh-interact/src/client/api.ts`
- Modify: `packages/dsh-ssh-interact/src/client/ChatOtp.tsx`
- Modify: `packages/dsh-ssh-interact/src/client/ConnectCard.tsx`
- Modify: `packages/dsh-ssh-interact/src/client/Panel.tsx`
- Modify: `packages/dsh-ssh-interact/src/client/index.ts` only if prop typing requires it
- Test: `packages/dsh-ssh-interact/test/http.test.ts`
- Test: `packages/dsh-ssh-interact/test/client-wiring.test.ts`

**Interfaces:**

```ts
liveStatus(ownerId: string)
liveAnswer(ownerId: string, value: string)
liveClose(ownerId: string)
```

`ChatOtpHost` and `ConnectCard` accept standard Slot prop `{ sessionId: string }` and pass it as owner. `/live/connect` and client `liveConnect` are removed; Tool execution is the sole connection starter.

- [ ] **Step 1: Add failing HTTP owner tests**

Assert GET/answer/close without `owner` returns HTTP 400. Start two owner states through the manager and verify each route reads/answers/closes only the requested owner.

- [ ] **Step 2: Add failing Client wiring tests**

Assert `ChatOtpHost` and `ConnectCard` pass `sessionId` to live API calls, and `Panel.tsx` no longer imports/calls `liveConnect` or renders a connection-based asset refresh action.

- [ ] **Step 3: Confirm RED**

```bash
cd packages/dsh-ssh-interact
pnpm vitest run test/http.test.ts test/client-wiring.test.ts
```

- [ ] **Step 4: Implement owner-required routes and Client calls**

Parse `owner` from the query string and reject empty values. Never call a global snapshot. Keep the existing loopback trust check.

Use Slot standard prop `sessionId` directly; do not discover identity from URL or global browser state.

Remove sidebar-triggered SSH discovery while preserving host/asset CRUD and manual asset entry.

- [ ] **Step 5: Confirm GREEN**

```bash
cd packages/dsh-ssh-interact
pnpm vitest run test/http.test.ts test/client-wiring.test.ts
```

### Task 5: Full review, build, and concurrent runtime verification

**Files:**
- Modify if review requires: only files already in this plan
- Update: `docs/superpowers/plans/2026-08-20-bastion-conversation-isolation.md`

- [ ] **Step 1: Run complete package verification**

```bash
cd packages/dsh-ssh-interact
pnpm test
pnpm typecheck
pnpm build
```

Expected: all tests pass; Host and Client bundles build.

- [ ] **Step 2: Simplify and request code review**

Review reuse, quality, efficiency, ownership leaks, missing owner fallbacks, and session lifecycle. Fix every Critical/Important issue and rerun affected tests.

- [ ] **Step 3: Reload Host and refresh both conversation pages**

Rebuild first, then restart `gui/501/com.dsh.web`. Refresh both browser conversations so Client Slot code uses `sessionId`.

- [ ] **Step 4: Verify two real conversations**

In two DSH conversations, have each Agent resolve its target from project deployment data and connect `aliyunbastion`. Verify:

- both conversations independently show MFA;
- answering one card does not settle the other;
- both can connect the same alias without `alias is busy`;
- `sshx_sessions` in each conversation lists only its own SSH session;
- commands execute only on each conversation's selected target.

- [ ] **Step 5: Commit and close tracking**

Commit only the design/plan and `dsh-ssh-interact` files. Append test/review/runtime evidence to `TICKET-0070`, mark it and `STORY-0020` done, and close `EPIC-0007` when no child work remains.
