# dsh-codex-usage

Host-only usage APIs for Codex. The combined Settings → Subscription usage panel in `dsh-grok-usage` displays remaining Codex quota.

## Install

```sh
pnpm install && pnpm build
dsh plugin --profile web add link:$(pwd)
```

Can be installed next to `dsh-grok-usage`. Restart `dsh web`.
