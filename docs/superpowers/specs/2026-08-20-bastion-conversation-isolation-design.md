# Bastion Conversation Isolation Design

## Problem

`dsh-ssh-interact` currently creates one process-wide `SessionHub` and one process-wide `GuiConnect`. Although `SessionHub` can hold several SSH records, live lookup and locking use only the bastion alias. `GuiConnect` has one `PromptBridge`, one `inflight` promise, and one `/live` snapshot. Consequently, separate DSH conversations can reuse or block each other's PTY, see the same MFA prompt, answer the wrong prompt, or close the other conversation's connection.

DSH exposes one stable identity on both planes:

- Host Tool execution: `exec.agent.id`
- Client session-scoped Slot standard prop: `sessionId`

Both values are the DSH `SessionId` for the owning conversation and will be used as `ownerId`.

## Product Contract

- Bastion gateway and asset configuration remains global.
- MFA, connection state, SSH PTY, alias locks, session reuse, commands, reads, sends, and closes are conversation-owned.
- The same conversation may reuse its ready SSH session across turns until the existing 30-minute idle timeout.
- Different conversations may concurrently connect the same bastion alias, including to different targets.
- A conversation cannot discover or operate another conversation's SSH session, even if it knows that SSH session's `sessionId`.
- The user still only handles SMS MFA; the Agent still resolves deployment targets from Yunxiao or deployment host groups.
- Host restart clears all runtime sessions; there is no automatic reconnect.

## Host Architecture

### Owner-aware SessionHub

`SessionRecord` gains `ownerId: string`. Every runtime method that touches SSH state requires the owner explicitly:

```ts
connect(ownerId, alias, options)
list(ownerId)
exec(ownerId, ref, command, timeoutMs, signal)
send(ownerId, ref, data, signal)
read(ownerId, ref, signal)
close(ownerId, ref)
```

Internal lookups require both owner and alias/session ID. Session IDs remain process-global and unique, but ownership is checked before returning a record.

Alias locks use an opaque composite key `(ownerId, alias)`. Therefore two owners can connect `aliyunbastion` concurrently, while duplicate connects inside one owner still receive `alias is busy`.

Ready-session reuse is limited to `findLive(ownerId, alias)`. Idle sweeping remains global over the record map and preserves the current 30-minute policy.

### Tool Ownership

Connection/session tools derive `ownerId` only from `exec.agent.id`. Nested Code Mode dispatches preserve `exec.agent`, so direct and nested calls share the same owner. If an Agent-owned context is absent, runtime tools fail closed with `agent-owned session required`.

Configuration tools (`sshx_list`, `sshx_add`) remain global. Runtime tools (`sshx_connect`, `sshx_sessions`, `sshx_exec`, `sshx_send`, `sshx_read`, `sshx_close`) expose only the current owner's state.

### Owner-aware GUI State

Replace the singleton `GuiConnect` state with an owner-keyed manager. Each owner receives independent:

- `PromptBridge`
- `inflight` connect promise
- current alias
- last connect result

The manager API requires `ownerId` for `connect`, `snapshot`, `answer`, and `close`. Owner state is removed after close and may be pruned after it has no prompt/inflight/live session for the idle window.

## Client and HTTP Architecture

`conversation.input.dock` and `tool.call.toolview` are session-scoped Slots and supply standard prop `sessionId`. `ChatOtpHost` and `ConnectCard` pass this value to every live API request.

The live API requires an owner query parameter, for example:

```text
GET  /plugins/dsh-ssh-interact/live?owner=<DSH sessionId>
POST /plugins/dsh-ssh-interact/live/answer?owner=<DSH sessionId>
POST /plugins/dsh-ssh-interact/live/close?owner=<DSH sessionId>
```

Missing owners return HTTP 400. The route never falls back to a global snapshot. The loopback trust check remains in place; owner scoping is a correctness boundary rather than an external authentication mechanism.

Tool execution starts connections on the Host. The sidebar no longer starts SSH discovery through `/live/connect`; it remains a configuration and manual-asset interface. Assets learned during Agent-owned connections continue to persist globally.

## Failure and Lifecycle Behavior

- A second connect in the same owner while MFA is pending returns that owner's existing snapshot/busy state; it cannot affect another owner.
- An MFA answer with the wrong owner returns `当前没有等待中的输入` and leaves the real prompt untouched.
- An owner attempting another owner's SSH `sessionId` receives the same not-found/reconnect result as an unknown session.
- `sshx_close` without a specific ref closes only the current owner's sessions.
- Plugin disposal closes all owners and all PTYs.
- Host restart intentionally drops runtime ownership and sessions; global configuration remains unchanged.

## Migration

There is no persisted runtime schema. Deploying the change requires rebuilding Host and Client bundles and restarting `dsh web`; existing live SSH sessions are dropped. The browser page must refresh to load session-scoped client requests. `~/.dsh/dsh-ssh-interact.json` is unchanged.

## Verification

Automated coverage will prove:

1. Two owners can concurrently connect the same alias without sharing locks or PTYs.
2. Same-owner ready reuse still works.
3. Cross-owner alias lookup and SSH sessionId access fail for exec/read/send/close.
4. Two GUI owners can wait for MFA simultaneously and answers resolve only their own bridges.
5. Live HTTP routes require owner and return only that owner's snapshot.
6. Client dock and Tool card send their Slot `sessionId` with live requests.
7. Sidebar no longer initiates SSH connections.
8. Existing MFA timeout, streaming GateShell selection, Agent-owned target, typecheck, build, and real SSH behavior remain green.
