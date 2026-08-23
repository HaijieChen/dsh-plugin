# dsh-ssh-interact — two-stage interactive SSH for DSH

English | [中文](README.zh.md)

A DeepSeek Harness plugin for **bastion hosts that ask for an SMS code, then a host menu**, then keep one PTY for `exec` / `send` / `read`.

It lives next to [`dsh-ssh`](https://github.com/zhu1090093659/dsh-web-ui/tree/main/packages/dsh-ssh) without modifying it. Direct SSH, SFTP, tunnels, and the SSH sidebar terminal stay there. A **堡垒机** sidebar entry sits immediately under **SSH** for host CRUD. This package does not read `~/.dsh/dsh-ssh.json`.

## Capabilities

| Tool | Role |
| --- | --- |
| `sshx_list` | List configured bastions plus aggregate inventory count/freshness (no resource candidates or key material) |
| `sshx_add` | Add or update a bastion (`alias`, `host`, `user`, `keyPath`; optional `port`, `passphrase`, `defaultTarget`) |
| `sshx_search_assets` | Canonical resource lookup. Cache-only by default; optionally performs an explicit authoritative refresh and returns structured match/freshness/reset states |
| `sshx_connect` | Connect to the exact Agent-provided `target`; cached direct-login shortcuts are revalidated and otherwise the live host menu is used |
| `sshx_exec` | Write one command on a `ready` PTY and read until the next shell prompt |
| `sshx_send` / `sshx_read` | Raw write / incremental read on the same PTY |
| `sshx_sessions` / `sshx_close` | List or close live sessions |

Within one conversation, connect reuses a `ready` session only when both alias and resolved resource identity match; a different target requires explicit `reset: true` and leaves the old PTY untouched until acknowledged. MFA, locks, and PTYs are isolated across conversations. Idle sessions drop after 30 minutes. There is **no auto-reconnect** (that would send another SMS).

## Resource resolution workflow

1. Call `sshx_search_assets(alias, query)` without `refresh`. This cache-only path needs no Agent owner, network, MFA, or live session.
2. Follow the structured `status`: refine the query for `ambiguous` / `no-match`; call again with `refresh: true` for `refresh-required`.
3. If refresh returns `reset-required`, acknowledge it with a second call using `refresh: true, reset: true`. The first call is a no-mutation preflight and the reset only affects that conversation and alias.
4. Call `sshx_connect(alias, target)` only for `status: unique` with `resolvedTarget`. A successful refresh retains its `awaiting-host` PTY, so this connect does not send a second SMS.

The Agent determines the resource machine; the human handles SMS MFA only and is never asked to choose a host. Exact operator-managed or legacy-preserved assets remain searchable, but cannot authorize a direct-login shortcut and are validated against the live menu. The plugin does not require Yunxiao or any other deployment system; project context or an external deployment source may provide the initial query.

## Security

- Hosts and revisioned resource inventory live in `~/.dsh/dsh-ssh-interact.json` (file `0600`, directory `0700`) and are committed through a unique temporary file plus atomic rename. The first metadata write for a legacy file creates one exact mode-`0600` sibling backup and never overwrites or auto-restores it.
- Optional key `passphrase` is stored in that private file in plaintext (same trust model as `dsh-ssh`).
- SMS codes stay in memory, are written to the PTY, and never land in the store, search/refresh output, tool-arg logs, or `sshx_sessions`.
- `sshx_list` reports bastion configuration plus inventory count/freshness, but no resource names, IPs, menu indices, or private key bytes. Resource candidates are available only through `sshx_search_assets`.
- Remote PTY output is returned verbatim and may contain secrets.

## Install

From this monorepo:

```sh
cd packages/dsh-ssh-interact
pnpm install && pnpm test && pnpm build
dsh plugin --profile web add link:$(pwd)
# restart dsh web
```

Plugin config: `enabled` (master switch, default true), `announceToAgent` (inject the tool workflow into the system prompt, default true), and `inventoryTtlMs` (authoritative inventory freshness TTL, default 24 hours; validated range 1 second to 365 days).

## Manual acceptance

Use key `~/.ssh/aliyun_bastionhost_ed25519` (already on this machine). Add the bastion in the **堡垒机** sidebar (or `sshx_add`) — this plugin does not inherit the `dsh-ssh` host table.

1. Search a known host without `refresh`: receive a structured cache status without SMS or a live session.
2. Search with `refresh: true`: complete SMS MFA, collect the full inventory, then receive a unique/ambiguous/no-match state and an `awaiting-host` handoff.
3. Call `sshx_connect` with the returned unique `resolvedTarget`: reuse the same PTY with no second SMS, then run `sshx_exec`.
4. With a ready same-alias PTY, refresh once to observe `reset-required`, then repeat with `reset: true`; verify other aliases and conversations survive.
5. Cancel an SMS refresh: verify the previous authoritative inventory and freshness remain unchanged.

## Limits

- Key auth only. The panel is config-only (no connect / terminal). No SFTP, tunnels, or cluster.
- `exec` is a PTY pseudo-exec: a command that prints a prompt-like line may be cut short.
- SMS and menu text use common Chinese/English patterns. Ordinary connect/read paths may return unmatched PTY text; structured search/refresh results never include raw screens.
- After idle close or process exit you must run the SMS handshake again.
