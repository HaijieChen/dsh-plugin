# dsh-ssh-interact — two-stage interactive SSH for DSH

English | [中文](README.zh.md)

A DeepSeek Harness plugin for **bastion hosts that ask for an SMS code, then a host menu**, then keep one PTY for `exec` / `send` / `read`.

It lives next to [`dsh-ssh`](https://github.com/zhu1090093659/dsh-web-ui/tree/main/packages/dsh-ssh) without modifying it. Direct SSH, SFTP, tunnels, and the SSH sidebar terminal stay there. A **堡垒机** sidebar entry sits immediately under **SSH** for host CRUD. This package does not read `~/.dsh/dsh-ssh.json`.

## Capabilities

| Tool | Role |
| --- | --- |
| `sshx_list` | List configured bastion entries (no key material) |
| `sshx_add` | Add or update a bastion (`alias`, `host`, `user`, `keyPath`; optional `port`, `passphrase`, `defaultTarget`) |
| `sshx_connect` | Two-stage handshake: SMS in the owning conversation, then select the Agent-provided `target`. The only tool that prompts the user |
| `sshx_exec` | Write one command on a `ready` PTY and read until the next shell prompt |
| `sshx_send` / `sshx_read` | Raw write / incremental read on the same PTY |
| `sshx_sessions` / `sshx_close` | List or close live sessions |

Within one conversation, connect reuses a `ready` session for the same alias unless `reset: true`. MFA, locks, and PTYs are isolated across conversations. Idle sessions drop after 30 minutes. There is **no auto-reconnect** (that would send another SMS).

## Security

- Hosts live in `~/.dsh/dsh-ssh-interact.json` (file `0600`, directory `0700`).
- Optional key `passphrase` is stored in that private file in plaintext (same trust model as `dsh-ssh`).
- SMS codes stay in memory, are written to the PTY, and never land in the store, tool-arg logs, or `sshx_sessions`.
- `sshx_list` only reports whether `keyPath` exists. Private key bytes never go to the model.
- Remote PTY output is returned verbatim and may contain secrets.

## Install

From this monorepo:

```sh
cd packages/dsh-ssh-interact
pnpm install && pnpm test && pnpm build
dsh plugin --profile web add link:$(pwd)
# restart dsh web
```

Plugin config: `enabled` (master switch, default true) and `announceToAgent` (inject the tool blurb into the system prompt, default true).

## Manual acceptance

Use key `~/.ssh/aliyun_bastionhost_ed25519` (already on this machine). Add the bastion in the **堡垒机** sidebar (or `sshx_add`) — this plugin does not inherit the `dsh-ssh` host table.

1. Connect **without** `target`: SMS popup → return the host menu to the Agent without selecting an arbitrary row.
2. Connect with `target=115.227.41.21`: SMS popup → auto-select → `sshx_exec`.
3. Connect the same alias in two conversations: each conversation gets its own MFA and PTY without cross-owner busy state.
4. Cancel the SMS popup: only the owning conversation's session disappears.

## Limits

- Key auth only. The panel is config-only (no connect / terminal). No SFTP, tunnels, or cluster.
- `exec` is a PTY pseudo-exec: a command that prints a prompt-like line may be cut short.
- SMS and menu text use common Chinese/English patterns; unmatched text is returned as-is.
- After idle close or process exit you must run the SMS handshake again.
