# Bastion MFA Recovery Design

## Problem

`sshx_connect` can wait for a browser-supplied MFA code until the model-tool ceiling expires. If the conversation dock is stale, hidden, or unanswered, `PromptBridge` has no deadline of its own. The singleton `GuiConnect.inflight` remains occupied until the underlying promise settles, so retries can attach to the same stale connection and appear unstable.

The `royi-oa` conversation proves the SSH transport itself is healthy: one connection reached `ready` and executed commands successfully, while later reconnect attempts ended at the 360-second tool ceiling with no live Session record.

## Scope

- Add an internal deadline to each `PromptBridge` wait.
- Route answer, cancellation, abort, supersession, and timeout through one cleanup path.
- Ensure cleanup removes the timer and abort listener before resolving or rejecting.
- Let `GuiConnect.inflight` settle normally after MFA timeout so a later connection starts fresh.
- Preserve the existing 30-minute idle expiry for ready SSH sessions.
- Preserve the current `sshx_connect` tool contract and conversation-dock UI.

## Behavior

1. When SSH requests MFA, the bridge publishes the prompt and starts a 180-second deadline.
2. A valid answer clears all pending resources and resolves the prompt.
3. Cancellation, an abort signal, supersession, or deadline expiry clears all pending resources and rejects with a specific reason.
4. `SessionHub` converts the rejection into a closed connection result; `GuiConnect` records the result and clears `inflight`.
5. A later `sshx_connect` call can create a new prompt and complete normally.

## Error Handling

- Timeout message: `SMS input timed out` for SMS prompts and `host selection timed out` for host prompts.
- Manual close remains `cancelled`.
- Abort remains `aborted`.
- A late answer after cleanup returns false and cannot resolve a newer prompt.

## Tests

- A bridge wait times out, rejects with the expected message, and clears `pending`.
- Answer before timeout resolves and does not later reject.
- Abort and cancel clear pending state.
- After timeout, a second bridge wait can be answered successfully.
- Existing SSH session, GateShell, client-wiring, typecheck, build, and real GUI smoke tests remain green.

## Non-Goals

- Automatic SSH reconnect.
- Changing the 30-minute idle retention policy.
- Supporting multiple simultaneous GUI MFA prompts.
- Changing the model-tool timeout or tool schema.
