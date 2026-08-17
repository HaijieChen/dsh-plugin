# dsh-release-board — environment release backlog

English | [中文](README.zh.md)

A DeepSeek Harness Web plugin that keeps a **per-environment release backlog**: SQL to run, env vars to change, and other notes. People check items off in the sidebar; the current-session agent lists them, executes with its own tools, then marks them done.

This plugin **does not run SQL, write remote env vars, or call SSH**. Execution stays with existing session tools (bash / `dsh-ssh`).

## Capabilities

- Sidebar entry **发布单**: environments, open items in three types, checkbox archive, reopen from history.
- Current-session tools: `release_envs` / `release_items` / `release_add` / `release_update` / `release_done` / `release_reopen`.

Default file: `<workspace>/.dsh/release-board.json` (mode `0600`). Set absolute `storePath` to share one file across projects.

Config: `enabled` (default true), `storePath` (optional absolute path), `announceToAgent` (default true).

## Install

```sh
cd packages/dsh-release-board
pnpm install && pnpm test && pnpm build
dsh plugin --profile web add link:$(pwd)
# 重启 dsh web
```

## Success checks

- After web-profile install + restart, the sidebar shows **发布单**.
- Create / rename / delete environments; add `sql` / `env` / `other` items.
- Checkbox archives into that environment's history; reopen returns it to the backlog.
- The current-session agent can list items, write `note`, and archive; a sidebar refresh matches the file.
- Unconfigured path: switching workspace switches data. Configured `storePath`: projects share one file.

## Limits

- Env values are stored in plaintext; the plugin does not edit workspace `.gitignore`.
- Last write wins; no merge.
- Web sidebar + current-session tools only; no TUI.
- No execution — correctness is on the agent and the remote environment.
