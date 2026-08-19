# Bastion MFA Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ensure an unanswered MFA prompt expires internally and never poisons later `sshx_connect` attempts.

**Architecture:** Keep the current `GuiConnect → SessionHub → PromptBridge` flow. Make `PromptBridge` own a 180-second deadline and one atomic settle path that clears the timer, Abort listener, public prompt, and private resolver state before resolving or rejecting; the existing `GuiConnect` completion handlers then clear `inflight` without protocol changes.

**Tech Stack:** TypeScript, Cordis host plugin, Vitest, ssh2.

## Global Constraints

- Preserve the existing `sshx_connect` schema and conversation-dock UI.
- Preserve the 30-minute idle expiry for ready sessions.
- Use `SMS input timed out` and `host selection timed out` as deadline errors.
- Late answers after settlement must return `false`.
- Follow test-first red-green verification.

---

### Task 1: Make PromptBridge waits self-expiring and reusable

**Files:**
- Modify: `packages/dsh-ssh-interact/src/prompt-bridge.ts:10-59`
- Test: `packages/dsh-ssh-interact/test/prompt-bridge.test.ts:1-17`
- Reference: `docs/superpowers/specs/2026-08-19-bastion-mfa-recovery-design.md`

**Interfaces:**
- Consumes: `AbortSignal`, `PendingPrompt`, and the existing `AskUser` methods.
- Produces: `new PromptBridge(timeoutMs?: number)`, preserving `sms()`, `chooseHost()`, `answer()`, `cancel()`, and `pending`.

- [ ] **Step 1: Write failing timeout and reuse tests**

Update the Vitest import and add cases that prove timeout cleanup, late-answer rejection, and a fresh second prompt:

```ts
import { describe, expect, it, vi } from 'vitest'

it('times out an unanswered SMS and allows a fresh prompt', async () => {
  vi.useFakeTimers()
  try {
    const bridge = new PromptBridge(1_000)
    const first = bridge.sms('OTP:')
    const rejected = expect(first).rejects.toThrow('SMS input timed out')

    await vi.advanceTimersByTimeAsync(1_000)
    await rejected
    expect(bridge.pending).toBeUndefined()
    expect(bridge.answer('late')).toBe(false)

    const second = bridge.sms('OTP again:')
    expect(bridge.answer('654321')).toBe(true)
    await expect(second).resolves.toBe('654321')
  } finally {
    vi.useRealTimers()
  }
})

it('clears pending state when aborted', async () => {
  const bridge = new PromptBridge(1_000)
  const abort = new AbortController()
  const pending = bridge.sms('OTP:', abort.signal)
  abort.abort()
  await expect(pending).rejects.toThrow('aborted')
  expect(bridge.pending).toBeUndefined()
})
```

- [ ] **Step 2: Run the focused test and confirm RED**

Run:

```bash
cd packages/dsh-ssh-interact
pnpm vitest run test/prompt-bridge.test.ts
```

Expected: FAIL because `PromptBridge` does not accept a timeout and unanswered prompts never reject.

- [ ] **Step 3: Implement one atomic PromptBridge settle path**

Introduce a waiter record and configurable deadline in `src/prompt-bridge.ts`:

```ts
interface PendingWait {
  resolve: (value: string) => void
  reject: (error: Error) => void
  signal?: AbortSignal
  onAbort?: () => void
  timer?: ReturnType<typeof setTimeout>
}

export class PromptBridge implements AskUser {
  pending: PendingPrompt | undefined
  private waiter: PendingWait | undefined

  constructor(private readonly timeoutMs = 180_000) {}

  private settle(waiter: PendingWait, action: () => void): boolean {
    if (this.waiter !== waiter) return false
    this.waiter = undefined
    this.pending = undefined
    if (waiter.timer !== undefined) clearTimeout(waiter.timer)
    if (waiter.signal !== undefined && waiter.onAbort !== undefined) {
      waiter.signal.removeEventListener('abort', waiter.onAbort)
    }
    action()
    return true
  }
}
```

Refactor `answer`, `cancel`, and `wait` to call `settle`. In `wait`, register an abort handler, start the deadline, and immediately invoke the abort handler when the supplied signal is already aborted. Deadline errors depend on `prompt.kind`:

```ts
const timeoutMessage = prompt.kind === 'sms'
  ? 'SMS input timed out'
  : 'host selection timed out'
```

The timeout callback must first verify that its waiter is still current, then reject through `settle`.

- [ ] **Step 4: Run focused tests and confirm GREEN**

Run:

```bash
cd packages/dsh-ssh-interact
pnpm vitest run test/prompt-bridge.test.ts
```

Expected: all PromptBridge tests PASS with no unhandled rejection or open timer.

- [ ] **Step 5: Run package verification**

Run:

```bash
cd packages/dsh-ssh-interact
pnpm test
pnpm typecheck
pnpm build
```

Expected: the complete suite passes, TypeScript reports no errors, and both host/client bundles build.

- [ ] **Step 6: Reload and smoke-test the real flow**

Reload the managed `com.dsh.web` LaunchAgent, refresh `http://127.0.0.1:3080`, then connect `aliyunbastion` to `10.20.32.1`. Verify the live state progresses `connecting → prompt:sms → awaiting-host → ready`, and run `whoami` through `sshx_exec` expecting `root`.

- [ ] **Step 7: Commit the implementation**

```bash
git add packages/dsh-ssh-interact/src/prompt-bridge.ts packages/dsh-ssh-interact/test/prompt-bridge.test.ts
git commit -m "fix: recover from unanswered bastion MFA prompts" -- packages/dsh-ssh-interact/src/prompt-bridge.ts packages/dsh-ssh-interact/test/prompt-bridge.test.ts
```

Update `TICKET-0058` with test and runtime evidence, mark it done, then mark `STORY-0018` and `EPIC-0007` done if no child work remains.

## Runtime Discovery Addendum

The real GateShell smoke test exposed a second race inside the same connection-stability boundary. A GateShell resource selection is two-phase: `:{number}<CR>` moves the highlight, then a later `<CR>` activates the highlighted row. The menu redraw between those phases must not be treated as a new selection request.

Additional implementation and verification:

- Modify `packages/dsh-ssh-interact/src/session.ts` to track jump submission and one pending activation Enter independently.
- Add `packages/dsh-ssh-interact/test/session.test.ts` coverage proving the state machine writes exactly `[':', '2', '4', '\r', '\r']`, does not resend the jump command, and reaches `ready`.
- Preserve the same execution timeout while waiting for the target shell after activation.
