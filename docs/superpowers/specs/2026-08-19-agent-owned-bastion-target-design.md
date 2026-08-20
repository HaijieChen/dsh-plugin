# Agent-Owned Bastion Target Design

## Problem

Alibaba GateShell streams its resource menu incrementally. `SessionHub` currently treats the first parsable row as a complete menu. If the requested target appears later, the early snapshot produces zero matches and falls back to `AskUser.chooseHost`, exposing a partial machine list to the user. In the observed `royi-oa` run, `target=10.20.32.1` was supplied, but only the first rows had arrived; the user selected row 002 and the plugin connected to the wrong machine.

## Product Contract

- The user only handles SMS MFA.
- The Agent owns resource-machine discovery and selection.
- For deployment and environment inspection, the Agent first queries the project's Yunxiao pipeline or deployment host group, then passes an explicit `target` to `sshx_connect`.
- The plugin never asks the user to select a machine.
- Sidebar `defaultTarget` is informational; it never substitutes for an Agent-supplied target.
- A missing or unmatched target must fail safely without connecting to an arbitrary resource.

## Connection Behavior

1. After MFA, collect menu output while it is still changing.
2. If an explicit target matches a parsed row, select that row immediately.
3. If no target was supplied, retain the live PTY at `awaiting-host` and return a `target is required` result to the Agent with the parsed screen/assets.
4. If a target remains unmatched after the menu is stable, retain the live PTY at `awaiting-host` and return `target not found: <target>` to the Agent.
5. A later `sshx_connect` call with a corrected target resumes the existing menu session.
6. The browser conversation dock renders only SMS prompts; host prompts are removed from the active flow.

## Menu Stability

A menu is stable when no additional terminal output arrives for a short settle window after at least one row has been parsed. The settle window must be configurable in tests and small relative to the existing handshake timeout. Target matching is checked on every new snapshot, so a late row can be selected without waiting for the full timeout.

## Agent Guidance

The system prompt will state that `sshx_connect` machine selection is Agent-owned. For deployment tasks, the Agent must inspect Yunxiao pipeline/deployment host-group data before connecting. It must pass `target`, and must not ask the user to choose from bastion assets.

## Safety

- Never select the first row as a fallback.
- Never call `AskUser.chooseHost` from the SSH handshake.
- Preserve the live menu session after target errors so the Agent can retry without another MFA when possible.
- Preserve the existing SMS MFA card, 180-second MFA timeout, GateShell paced keys, and 30-minute idle expiry.

## Tests

- A target at row 24 arriving after rows 1–2 is selected automatically; `chooseHost` is never called.
- No target returns `awaiting-host` with `target is required`; no bytes are written to select a row.
- An unmatched target after menu stability returns `target not found`; no bytes are written.
- A corrected target can resume the existing awaiting-host session and reach `ready`.
- Existing PromptBridge, GateShell, typecheck, build, and real SSH tests remain green.
